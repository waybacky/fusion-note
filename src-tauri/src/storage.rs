use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

/// 文件树节点
#[derive(Serialize, Clone, Debug)]
pub struct FileNode {
    pub name: String,
    pub path: String, // vault 相对路径（正斜杠）
    pub kind: String, // "folder" | "file"
    pub ext: String,  // 文件扩展名（不含点）
    pub children: Vec<FileNode>,
}

/// 笔记元信息（阶段二：属性面板使用）
#[derive(Serialize, Clone, Debug)]
#[allow(dead_code)]
pub struct NoteMeta {
    pub path: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    pub tags: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TrashItem {
    pub id: String,
    pub original_path: String,
    pub deleted_at: String,
    pub display_name: String,
}

const HIDDEN_DIRS: &[&str] = &[".appdata", ".trash", ".git", ".obsidian", "node_modules", "target"];
const MARKDOWN_EXTS: &[&str] = &["md", "markdown", "txt"];

/// 判断是否为 Markdown 笔记文件
pub fn is_note_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    has_note_extension(path)
}

/// Also usable for removed files, which no longer satisfy is_file().
pub fn has_note_extension(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    MARKDOWN_EXTS.contains(&ext.as_str())
}

/// 判断是否为应该隐藏的目录
fn is_hidden_dir(name: &str) -> bool {
    name.starts_with('.') && !name.is_empty() || HIDDEN_DIRS.contains(&name)
}

/// 构建 vault 目录结构（若不存在则创建）
pub fn create_vault(root: &Path) -> Result<(), String> {
    fs::create_dir_all(root.join(".appdata")).map_err(|e| e.to_string())?;
    fs::create_dir_all(root.join("assets").join("images")).map_err(|e| e.to_string())?;
    fs::create_dir_all(root.join("assets").join("files")).map_err(|e| e.to_string())?;
    fs::create_dir_all(root.join("templates")).map_err(|e| e.to_string())?;
    fs::create_dir_all(root.join(".trash")).map_err(|e| e.to_string())?;
    Ok(())
}

/// 校验 vault 是否有效（含 .appdata 目录或可创建）
pub fn validate_vault(root: &Path) -> Result<(), String> {
    if !root.exists() {
        return Err(format!("路径不存在: {}", root.display()));
    }
    if !root.is_dir() {
        return Err(format!("不是目录: {}", root.display()));
    }
    Ok(())
}

/// 递归构建文件树
pub fn list_tree(root: &Path) -> Result<Vec<FileNode>, String> {
    build_tree(root, root)
}

fn build_tree(root: &Path, dir: &Path) -> Result<Vec<FileNode>, String> {
    let mut nodes: Vec<FileNode> = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
    let mut list: Vec<_> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .collect();
    // 目录优先，按名称排序
    list.sort_by(|a, b| {
        let a_dir = a.is_dir();
        let b_dir = b.is_dir();
        a_dir
            .cmp(&b_dir)
            .reverse()
            .then_with(|| a.file_name().unwrap_or_default().cmp(&b.file_name().unwrap_or_default()))
    });

    for path in list {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        if is_hidden_dir(&name) {
            continue;
        }
        let rel = path
            .strip_prefix(root)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        if path.is_dir() {
            let children = build_tree(root, &path)?;
            nodes.push(FileNode {
                name,
                path: rel,
                kind: "folder".into(),
                ext: String::new(),
                children,
            });
        } else {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            nodes.push(FileNode {
                name,
                path: rel,
                kind: "file".into(),
                ext,
                children: Vec::new(),
            });
        }
    }
    Ok(nodes)
}

/// 读取文件内容（UTF-8）
pub fn read_file(root: &Path, rel_path: &str) -> Result<String, String> {
    let full = resolve(root, rel_path)?;
    fs::read_to_string(&full).map_err(|e| format!("读取失败 {}: {}", rel_path, e))
}

/// 写入文件内容（自动创建父目录）
pub fn write_file(root: &Path, rel_path: &str, content: &str) -> Result<(), String> {
    let full = resolve(root, rel_path)?;
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&full, content).map_err(|e| format!("写入失败 {}: {}", rel_path, e))
}

/// 创建新笔记，返回相对路径
pub fn create_note(root: &Path, title: &str, folder: Option<&str>) -> Result<String, String> {
    let safe_title = sanitize_filename(title);
    let mut rel = String::new();
    if let Some(f) = folder {
        if !f.trim().is_empty() {
            rel.push_str(&f.trim().trim_matches('/'));
            rel.push('/');
        }
    }
    // 处理重名：标题 (1).md、标题 (2).md
    let base = rel.clone();
    let mut candidate = format!("{}{}.md", base, safe_title);
    let mut i = 1;
    while resolve(root, &candidate)?.exists() {
        candidate = format!("{}{} ({}).md", base, safe_title, i);
        i += 1;
        if i > 1000 {
            return Err("无法生成唯一文件名".into());
        }
    }
    let now = now_str();
    let front = format!(
        "---\ntitle: {}\ncreated: {}\nupdated: {}\ntags: []\n---\n\n",
        title, now, now
    );
    write_file(root, &candidate, &front)?;
    Ok(candidate)
}

/// 重命名/移动文件
pub fn rename_file(root: &Path, old_rel: &str, new_rel: &str) -> Result<(), String> {
    let old_full = resolve(root, old_rel)?;
    let new_full = resolve(root, new_rel)?;
    if !old_full.exists() {
        return Err(format!("源文件不存在: {}", old_rel));
    }
    if new_full.exists() {
        return Err(format!("目标已存在: {}", new_rel));
    }
    if let Some(parent) = new_full.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::rename(&old_full, &new_full).map_err(|e| format!("重命名失败: {}", e))
}

/// 删除文件（移动到 .trash）
pub fn delete_file(root: &Path, rel_path: &str) -> Result<(), String> {
    let full = resolve(root, rel_path)?;
    if !full.exists() {
        return Err(format!("文件不存在: {}", rel_path));
    }
    let trash = root.join(".trash");
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    let dest = trash.join(format!("{id}.data"));
    let item = TrashItem {
        id: id.clone(), original_path: rel_path.replace('\\', "/"),
        deleted_at: now_str(),
        display_name: full.file_name().and_then(|n| n.to_str()).unwrap_or("deleted").to_string(),
    };
    fs::rename(&full, &dest).map_err(|e| format!("删除失败: {}", e))?;
    if let Err(error) = fs::write(trash.join(format!("{id}.json")), serde_json::to_vec(&item).map_err(|e| e.to_string())?) {
        let _ = fs::rename(&dest, &full);
        return Err(format!("记录回收站信息失败: {error}"));
    }
    Ok(())
}

pub fn list_trash(root: &Path) -> Result<Vec<TrashItem>, String> {
    let trash = root.join(".trash");
    let mut items = Vec::new();
    for entry in fs::read_dir(&trash).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        if !path.is_file() { continue; }
        let name = entry.file_name().to_string_lossy().to_string();
        let mut metadata = false;
        if name.ends_with(".json") {
            if let Ok(raw) = fs::read_to_string(&path) {
                if let Ok(item) = serde_json::from_str::<TrashItem>(&raw) {
                    if trash.join(format!("{}.data", item.id)).is_file() {
                        items.push(item);
                        metadata = true;
                    }
                }
            }
        }
        if !metadata && !name.ends_with(".data") {
            // Files from older versions had no metadata and can be restored to the vault root.
            items.push(TrashItem { id: format!("legacy:{name}"), original_path: name.clone(),
                deleted_at: "旧版删除".into(), display_name: name });
        }
    }
    items.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at));
    Ok(items)
}

/// 清空回收站（永久删除所有已删条目），返回删除的文件数
pub fn clear_trash(root: &Path) -> Result<usize, String> {
    let trash = root.join(".trash");
    if !trash.is_dir() {
        return Ok(0);
    }
    let mut count = 0;
    for entry in fs::read_dir(&trash).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        if path.is_file() && fs::remove_file(&path).is_ok() {
            count += 1;
        }
    }
    Ok(count)
}

/// 永久删除回收站中的单个条目
pub fn delete_trash_item(root: &Path, id: &str) -> Result<(), String> {
    let trash = root.join(".trash");
    if let Some(name) = id.strip_prefix("legacy:") {
        if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." {
            return Err("非法回收站条目".into());
        }
        fs::remove_file(trash.join(name)).map_err(|e| e.to_string())?;
        return Ok(());
    }
    uuid::Uuid::parse_str(id).map_err(|_| "非法回收站条目".to_string())?;
    let data = trash.join(format!("{id}.data"));
    let meta = trash.join(format!("{id}.json"));
    if data.is_file() {
        fs::remove_file(&data).map_err(|e| e.to_string())?;
    }
    if meta.is_file() {
        fs::remove_file(&meta).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn restore_trash(root: &Path, id: &str) -> Result<String, String> {    let trash = root.join(".trash");
    let (source, original, metadata) = if let Some(name) = id.strip_prefix("legacy:") {
        if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." { return Err("非法回收站条目".into()); }
        (trash.join(name), name.to_string(), None)
    } else {
        uuid::Uuid::parse_str(id).map_err(|_| "非法回收站条目".to_string())?;
        let metadata = trash.join(format!("{id}.json"));
        let item: TrashItem = serde_json::from_slice(&fs::read(&metadata).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        if item.id != id { return Err("回收站条目不匹配".into()); }
        (trash.join(format!("{id}.data")), item.original_path, Some(metadata))
    };
    if !source.is_file() { return Err("回收站文件不存在".into()); }
    let mut target_rel = original.clone();
    let mut candidate = resolve(root, &target_rel)?;
    let stem = Path::new(&original).file_stem().and_then(|s| s.to_str()).unwrap_or("已恢复");
    let extension = Path::new(&original).extension().and_then(|s| s.to_str()).unwrap_or("");
    let parent = Path::new(&original).parent().filter(|p| p != &Path::new("")).map(|p| p.to_string_lossy().replace('\\', "/"));
    let mut number = 1;
    while candidate.exists() {
        let filename = if extension.is_empty() { format!("{stem} (恢复 {number})") } else { format!("{stem} (恢复 {number}).{extension}") };
        target_rel = parent.as_deref().map(|dir| format!("{dir}/{filename}")).unwrap_or(filename);
        candidate = resolve(root, &target_rel)?;
        number += 1;
    }
    if let Some(dir) = candidate.parent() { fs::create_dir_all(dir).map_err(|e| e.to_string())?; }
    fs::rename(&source, &candidate).map_err(|e| format!("恢复失败: {e}"))?;
    if let Some(metadata) = metadata { let _ = fs::remove_file(metadata); }
    Ok(target_rel)
}

/// 安全路径解析：防止路径穿越
fn resolve(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let clean = rel_path.replace('\\', "/");
    if clean.is_empty() || clean.starts_with('/') || clean.split('/').any(|p| p == ".." || p.contains(':')) {
        return Err("非法路径".into());
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let full = root.join(&clean);
    let mut ancestor = full.as_path();
    while !ancestor.exists() {
        ancestor = ancestor.parent().ok_or("非法路径")?;
    }
    if !ancestor.canonicalize().map_err(|e| e.to_string())?.starts_with(&root) {
        return Err("路径超出笔记库".into());
    }
    Ok(full)
}

/// Common YAML string-list forms used by Obsidian properties (flow list, block list, scalar).
pub fn frontmatter_list(content: &str, keys: &[&str]) -> Vec<String> {
    let mut lines = content.lines();
    if lines.next().map(str::trim) != Some("---") { return Vec::new(); }
    let mut values = Vec::new();
    let mut collecting = false;
    for line in lines {
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." { break; }
        if collecting && trimmed.starts_with("- ") {
            let value = trimmed[2..].trim().trim_matches(['\'', '"']).trim();
            if !value.is_empty() { values.push(value.to_string()); }
            continue;
        }
        if trimmed.is_empty() || trimmed.starts_with('#') { continue; }
        collecting = false;
        let Some((key, value)) = trimmed.split_once(':') else { continue; };
        if !keys.contains(&key.trim()) { continue; }
        let value = value.trim();
        if value.is_empty() { collecting = true; continue; }
        let flow = value.starts_with('[') && value.ends_with(']');
        let body = if flow { &value[1..value.len() - 1] } else { value };
        let mut quote = None;
        let mut buffer = String::new();
        for ch in body.chars().chain(std::iter::once(',')) {
            if ch == '\'' || ch == '"' {
                if quote == Some(ch) { quote = None; } else if quote.is_none() { quote = Some(ch); } else { buffer.push(ch); }
            } else if ch == ',' && quote.is_none() && (flow || buffer.len() == body.len()) {
                if !buffer.trim().is_empty() { values.push(buffer.trim().to_string()); }
                buffer.clear();
            } else { buffer.push(ch); }
        }
        if !buffer.trim().trim_end_matches(',').is_empty() { values.push(buffer.trim().trim_end_matches(',').to_string()); }
    }
    values.sort(); values.dedup(); values
}

/// 文件名清洗（去非法字符）
fn sanitize_filename(name: &str) -> String {
    let mut s: String = name
        .trim()
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => ' ',
            c => c,
        })
        .collect();
    while s.contains("  ") {
        s = s.replace("  ", " ");
    }
    let s = s.trim().to_string();
    if s.is_empty() {
        "未命名".into()
    } else {
        s
    }
}

/// 从文件名推断标题（去掉扩展名）
pub fn title_from_filename(name: &str) -> String {
    let p = Path::new(name);
    p.file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(name)
        .to_string()
}

/// 从 Markdown 内容解析标题：优先 front matter title，其次第一个 # 标题；
/// 若均为空或占位"未命名"，回退到文件名（fallback）
pub fn extract_title(content: &str, fallback: &str) -> String {
    let meaningful = |s: &str| {
        let t = s.trim().trim_matches('"').trim_matches('\'').trim();
        !t.is_empty() && t != "未命名"
    };
    // front matter
    if content.starts_with("---") {
        if let Some(end) = content[3..].find("\n---") {
            let fm = &content[3..3 + end];
            for line in fm.lines() {
                let line = line.trim();
                if let Some(v) = line.strip_prefix("title:") {
                    let t = v.trim().trim_matches('"').trim_matches('\'').to_string();
                    if meaningful(&t) {
                        return t;
                    }
                }
            }
        }
    }
    // 第一个 # 标题
    for line in content.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("# ") {
            let r = rest.trim();
            if meaningful(r) {
                return r.to_string();
            }
        }
        if t.starts_with("#") && !t.starts_with("##") {
            let r = t[1..].trim();
            if meaningful(r) {
                return r.to_string();
            }
        }
    }
    fallback.to_string()
}

/// 解析 tags（front matter 或行内 #标签）
pub fn extract_tags(content: &str) -> Vec<String> {
    let mut tags = frontmatter_list(content, &["tags"]);
    // 行内 #标签（用捕获组代替 look-behind）
    let re = regex::Regex::new(r"(?m)(^|[^\w#])#([\p{Han}\w\-]+)").unwrap();
    for cap in re.captures_iter(content) {
        let t = cap[2].to_string();
        if !tags.contains(&t) {
            tags.push(t);
        }
    }
    tags
}

pub fn now_str() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

/// 收集 vault 内所有笔记文件的相对路径
pub fn collect_note_files(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for entry in walkdir::WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            !is_hidden_dir(&name)
        })
        .filter_map(|e| e.ok())
    {
        if entry.file_type().is_file() && is_note_file(entry.path()) {
            if let Ok(rel) = entry.path().strip_prefix(root) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    out.sort();
    out
}

/// 打包 vault 全部笔记为 zip（用于备份与同步）
pub fn pack_vault_zip(root: &Path) -> Result<Vec<u8>, String> {
    use std::io::Write;
    let mut buf: Vec<u8> = Vec::new();
    {
        let mut zw = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for file in collect_note_files(root) {
            let full = root.join(&file);
            if let Ok(content) = std::fs::read_to_string(&full) {
                zw.start_file(file, options).map_err(|e| e.to_string())?;
                zw.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
            }
        }
        zw.finish().map_err(|e| e.to_string())?;
    }
    Ok(buf)
}

/// 每日自动备份：.appdata/backups/YYYY-MM-DD.zip（同一天只备份一次）
pub fn auto_backup(root: &Path) -> Result<Option<String>, String> {
    let backup_dir = root.join(".appdata").join("backups");
    std::fs::create_dir_all(&backup_dir).map_err(|e| e.to_string())?;
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let target = backup_dir.join(format!("{}.zip", today));
    if target.exists() {
        return Ok(None);
    }
    let data = pack_vault_zip(root)?;
    std::fs::write(&target, data).map_err(|e| format!("备份失败: {}", e))?;
    // 只保留最近 30 份
    let mut names: Vec<_> = std::fs::read_dir(&backup_dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().map(|x| x == "zip").unwrap_or(false))
        .collect();
    names.sort();
    while names.len() > 30 {
        if let Some(oldest) = names.first() {
            std::fs::remove_file(oldest).ok();
        }
        names.remove(0);
    }
    Ok(Some(target.to_string_lossy().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmpdir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("fn_test_{}_{}", name, uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_create_vault_structure() {
        let dir = tmpdir("vault");
        create_vault(&dir).unwrap();
        assert!(dir.join(".appdata").is_dir());
        assert!(dir.join("assets").join("images").is_dir());
        assert!(dir.join("templates").is_dir());
        assert!(dir.join(".trash").is_dir());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_create_note_with_frontmatter() {
        let dir = tmpdir("note");
        create_vault(&dir).unwrap();
        let rel = create_note(&dir, "我的第一篇笔记", None).unwrap();
        assert_eq!(rel, "我的第一篇笔记.md");
        let content = fs::read_to_string(dir.join(&rel)).unwrap();
        assert!(content.starts_with("---"));
        assert!(content.contains("title: 我的第一篇笔记"));
        assert!(content.contains("tags: []"));
        // 重名处理
        let rel2 = create_note(&dir, "我的第一篇笔记", None).unwrap();
        assert_eq!(rel2, "我的第一篇笔记 (1).md");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_extract_title_and_tags() {
        let content = "---\ntitle: 测试标题\ntags: [工作, 重要]\n---\n\n# 正文标题\n一些内容 #生活";
        assert_eq!(extract_title(content, "fallback"), "测试标题");
        let tags = extract_tags(content);
        assert!(tags.contains(&"工作".to_string()));
        assert!(tags.contains(&"重要".to_string()));
        assert!(tags.contains(&"生活".to_string()));
        // 无 front matter 时取第一个标题
        let c2 = "第一条\n# 一级标题\n内容";
        assert_eq!(extract_title(c2, "fallback"), "一级标题");
    }

    #[test]
    fn test_file_tree_and_hidden() {
        let dir = tmpdir("tree");
        create_vault(&dir).unwrap();
        write_file(&dir, "a.md", "# A").unwrap();
        write_file(&dir, "sub/b.md", "# B").unwrap();
        let tree = list_tree(&dir).unwrap();
        let names: Vec<String> = tree.iter().map(|n| n.name.clone()).collect();
        assert!(names.contains(&"a.md".to_string()));
        assert!(names.contains(&"sub".to_string()));
        // 隐藏目录不出现
        assert!(!names.iter().any(|n| n == ".appdata"));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_trash_restores_original_folder_and_avoids_collisions() {
        let dir = tmpdir("trash");
        create_vault(&dir).unwrap();
        write_file(&dir, "work/note.md", "original").unwrap();
        delete_file(&dir, "work/note.md").unwrap();
        let items = list_trash(&dir).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].original_path, "work/note.md");
        write_file(&dir, "work/note.md", "new").unwrap();
        let restored = restore_trash(&dir, &items[0].id).unwrap();
        assert_eq!(restored, "work/note (恢复 1).md");
        assert_eq!(read_file(&dir, &restored).unwrap(), "original");
        assert_eq!(read_file(&dir, "work/note.md").unwrap(), "new");
        assert!(list_trash(&dir).unwrap().is_empty());
        fs::remove_dir_all(&dir).ok();
    }
}
