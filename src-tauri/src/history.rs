use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// 版本信息
#[derive(Serialize, Clone, Debug)]
pub struct VersionInfo {
    pub timestamp: String,
    pub time_label: String,
}

const MAX_VERSIONS: usize = 30;

fn history_dir(root: &Path, rel_path: &str) -> PathBuf {
    root.join(".appdata").join("history").join(rel_path)
}

fn validate_rel_path(rel_path: &str) -> Result<(), String> {
    if rel_path.is_empty() || rel_path.starts_with(['/', '\\'])
        || rel_path.split(['/', '\\']).any(|part| part.is_empty() || part == ".." || part.contains(':')) {
        return Err("非法笔记路径".into());
    }
    Ok(())
}

/// 保存一个版本（写入前调用，content 为旧内容）
pub fn save_version(root: &Path, rel_path: &str, old_content: &str) -> Result<(), String> {
    validate_rel_path(rel_path)?;
    if old_content.is_empty() {
        return Ok(());
    }
    let dir = history_dir(root, rel_path);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ts = chrono::Local::now().format("%Y%m%d-%H%M%S-%3f").to_string();
    // 同毫秒多次保存时追加序号，避免覆盖（版本号升序：无后缀 < -2 < -3）
    let mut file = dir.join(format!("{}.md", ts));
    let mut n = 2;
    while file.exists() {
        file = dir.join(format!("{}-{}.md", ts, n));
        n += 1;
    }
    fs::write(&file, old_content).map_err(|e| e.to_string())?;
    // 清理超出上限的最旧版本
    let mut names: Vec<PathBuf> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().map(|x| x == "md").unwrap_or(false))
        .collect();
    names.sort_by_cached_key(|p| {
        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let base = name.trim_end_matches(".md");
        if let Some((t, s)) = base.rsplit_once('-') {
            if t.len() >= 15 && s.len() != 3 {
                return (t.to_string(), s.parse::<i64>().unwrap_or(1));
            }
        }
        (base.to_string(), 1)
    });
    while names.len() > MAX_VERSIONS {
        if let Some(oldest) = names.first() {
            fs::remove_file(oldest).ok();
        }
        names.remove(0);
    }
    Ok(())
}

/// 列出版本（新 → 旧）
pub fn list_versions(root: &Path, rel_path: &str) -> Result<Vec<VersionInfo>, String> {
    validate_rel_path(rel_path)?;
    let dir = history_dir(root, rel_path);
    let mut out = Vec::new();
    if !dir.is_dir() {
        return Ok(out);
    }
    let mut names: Vec<String> = fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            name.ends_with(".md").then_some(name)
        })
        .collect();
    names.sort_by_cached_key(|name| {
        // 排序键 = (时间戳, 序号)；无序号视为 1（最早），-2/-3 依次更新
        let base = name.trim_end_matches(".md");
        if let Some((t, s)) = base.rsplit_once('-') {
            if t.len() >= 15 && s.len() != 3 {
                return (t.to_string(), s.parse::<i64>().unwrap_or(1));
            }
        }
        (base.to_string(), 1)
    });
    names.reverse();
    for name in names {
        let ts = name.trim_end_matches(".md").to_string();
        let time_label = ts.replace('-', " ").replace('_', " ").replace('T', " ");
        out.push(VersionInfo { timestamp: ts, time_label });
    }
    Ok(out)
}

/// 读取指定版本内容
pub fn read_version(root: &Path, rel_path: &str, timestamp: &str) -> Result<String, String> {
    validate_rel_path(rel_path)?;
    if timestamp.is_empty() || !timestamp.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return Err("非法版本号".into());
    }
    let file = history_dir(root, rel_path).join(format!("{}.md", timestamp));
    fs::read_to_string(&file).map_err(|e| format!("读取版本失败: {}", e))
}

/// 恢复指定版本到主文件
pub fn restore_version(root: &Path, rel_path: &str, timestamp: &str) -> Result<(), String> {
    let content = read_version(root, rel_path, timestamp)?;
    crate::storage::write_file(root, rel_path, &content)
}

pub fn move_versions(root: &Path, old_rel: &str, new_rel: &str) -> Result<(), String> {
    validate_rel_path(old_rel)?;
    validate_rel_path(new_rel)?;
    let old = history_dir(root, old_rel);
    if !old.is_dir() { return Ok(()); }
    let new = history_dir(root, new_rel);
    if !new.exists() {
        if let Some(parent) = new.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        return fs::rename(old, new).map_err(|e| e.to_string());
    }
    for entry in fs::read_dir(&old).map_err(|e| e.to_string())?.flatten() {
        let source = entry.path();
        if !source.is_file() { continue; }
        let name = entry.file_name().to_string_lossy().to_string();
        let mut target = new.join(&name);
        let mut number = 2;
        while target.exists() {
            target = new.join(format!("{}-{}.md", name.trim_end_matches(".md"), number));
            number += 1;
        }
        fs::rename(source, target).map_err(|e| e.to_string())?;
    }
    let _ = fs::remove_dir(old);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fn_hist_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_save_list_restore() {
        let dir = tmpdir();
        crate::storage::create_vault(&dir).unwrap();
        let rel = "笔记.md";
        fs::write(dir.join(rel), "版本一").unwrap();

        save_version(&dir, rel, "版本一").unwrap();
        save_version(&dir, rel, "版本二").unwrap();

        let versions = list_versions(&dir, rel).unwrap();
        assert_eq!(versions.len(), 2);

        // 恢复第一个版本（时间戳排序后取最旧）
        let oldest = versions.last().unwrap().timestamp.clone();
        let content = read_version(&dir, rel, &oldest).unwrap();
        assert_eq!(content, "版本一");

        restore_version(&dir, rel, &oldest).unwrap();
        let now = fs::read_to_string(dir.join(rel)).unwrap();
        assert_eq!(now, "版本一");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_max_versions_capped() {
        let dir = tmpdir();
        crate::storage::create_vault(&dir).unwrap();
        let rel = "n.md";
        for i in 0..40 {
            save_version(&dir, rel, &format!("v{}", i)).unwrap();
        }
        let versions = list_versions(&dir, rel).unwrap();
        assert!(versions.len() <= MAX_VERSIONS);
        fs::remove_dir_all(&dir).ok();
    }
}
