mod index;
mod note_links;
mod storage;
mod watcher;
mod sync;
mod history;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use index::{Backlink, GraphData, IndexDb, PageInfo, SearchHit};
use serde::Serialize;
use storage::FileNode;

struct AppState {
    vault_root: Mutex<Option<PathBuf>>,
    index: Mutex<Option<Arc<Mutex<IndexDb>>>>,
    watcher: Mutex<Option<watcher::VaultWatcher>>,
    server_child: Mutex<Option<std::process::Child>>,
}

fn state_vault(state: &AppState) -> Result<PathBuf, String> {
    state
        .vault_root
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "尚未打开库（Vault）".to_string())
}

fn state_index(state: &AppState) -> Result<Arc<Mutex<IndexDb>>, String> {
    state
        .index
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "索引尚未初始化".to_string())
}

/// 初始化 vault（创建目录结构 + 索引 + 文件监听 + 自动备份）
fn init_vault(state: &AppState, root: PathBuf) -> Result<(), String> {
    storage::create_vault(&root)?;
    let _ = storage::auto_backup(&root);
    let db_path = root.join(".appdata").join("index.db");
    let db = IndexDb::open(&db_path)?;
    db.full_index(&root)?;
    let db = Arc::new(Mutex::new(db));
    *state.index.lock().unwrap() = Some(db.clone());
    *state.vault_root.lock().unwrap() = Some(root.clone());
    // 文件监听
    *state.watcher.lock().unwrap() = Some(watcher::VaultWatcher::spawn(root, db).map_err(|e| e.to_string())?);
    Ok(())
}

/// 递归收集 vault 下所有 .md 文件（跳过内部目录）
fn collect_md_files(root: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for entry in entries.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(".appdata") || name.starts_with(".trash") || name.starts_with(".git") {
            continue;
        }
        if p.is_dir() {
            collect_md_files(&p, out);
        } else if storage::is_note_file(&p) {
            out.push(p);
        }
    }
}

/// 从 Markdown 中移除指定标签（front matter tags 列表 + 行内 #标签），返回是否修改
fn strip_tag_from_markdown(content: &str, tag: &str) -> Option<String> {
    let mut changed = false;
    let mut out = String::with_capacity(content.len());
    let mut in_frontmatter = false;
    let mut in_tag_list = false;
    let mut in_fence = false;
    for (number, line) in content.split_inclusive('\n').enumerate() {
        let trimmed = line.trim();
        if number == 0 && trimmed == "---" {
            in_frontmatter = true;
            out.push_str(line);
            continue;
        }
        if in_frontmatter {
            if trimmed == "---" { in_frontmatter = false; in_tag_list = false; out.push_str(line); continue; }
            if let Some(value) = trimmed.strip_prefix("tags:") {
                in_tag_list = value.trim().is_empty();
                if value.trim().starts_with('[') && value.trim().ends_with(']') {
                    let keep: Vec<_> = value.trim().trim_start_matches('[').trim_end_matches(']')
                        .split(',').map(str::trim).filter(|item| {
                            !item.is_empty() && item.trim_matches(['\'', '"']) != tag
                        }).collect();
                    let suffix = if line.ends_with('\n') { "\n" } else { "" };
                    let replacement = format!("tags: [{}]{}", keep.join(", "), suffix);
                    changed |= replacement != line;
                    out.push_str(&replacement);
                    continue;
                }
            } else if in_tag_list && trimmed.starts_with("- ") {
                if trimmed[2..].trim().trim_matches(['\'', '"']) == tag {
                    changed = true;
                    continue;
                }
            } else if !trimmed.is_empty() && !line.starts_with([' ', '\t']) {
                in_tag_list = false;
            }
            out.push_str(line);
            continue;
        }
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            out.push_str(line);
            continue;
        }
        if in_fence { out.push_str(line); continue; }
        let mut rest = line;
        while let Some(at) = rest.find('#') {
            let (before, after) = rest.split_at(at);
            out.push_str(before);
            let matched = after.strip_prefix(&format!("#{tag}"));
            let prev = before.chars().last().or_else(|| out.chars().last());
            let boundary_before = prev.is_none_or(|c| !c.is_alphanumeric() && c != '_' && c != '-');
            let boundary_after = matched.is_some_and(|tail| tail.chars().next().is_none_or(|c| !c.is_alphanumeric() && c != '_' && c != '-'));
            if boundary_before && boundary_after {
                changed = true;
                rest = matched.unwrap();
            } else {
                out.push('#');
                rest = &after[1..];
            }
        }
        out.push_str(rest);
    }
    changed.then_some(out)
}

#[cfg(test)]
mod tag_tests {
    use super::strip_tag_from_markdown;
    #[test]
    fn removes_exact_tag_without_damaging_neighbors_or_code() {
        let source = "---\ntags: [foo, foobar, '中']\n---\n#foo #foobar #foo-bar\n```md\n#foo\n```\n";
        let result = strip_tag_from_markdown(source, "foo").unwrap();
        assert!(result.contains("tags: [foobar, '中']"));
        assert!(result.contains("#foobar #foo-bar"));
        assert!(result.contains("```md\n#foo\n```"));
    }
}

/// 移除标签：从所有含该标签的笔记中删除（front matter + 行内）
#[tauri::command]
fn tag_remove(state: tauri::State<AppState>, tag: String) -> Result<usize, String> {
    let root = state_vault(&state)?;
    let tag = tag.trim().trim_start_matches('#').to_string();
    if tag.is_empty() {
        return Err("标签不能为空".into());
    }
    let mut files: Vec<std::path::PathBuf> = Vec::new();
    collect_md_files(&root, &mut files);
    let mut removed = 0usize;
    for f in files {
        let Ok(content) = std::fs::read_to_string(&f) else { continue };
        let Some(new_content) = strip_tag_from_markdown(&content, &tag) else { continue };
        if std::fs::write(&f, new_content).is_err() {
            continue;
        }
        removed += 1;
        // 刷新索引
        if let Ok(rel) = f.strip_prefix(&root) {
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if let Ok(index) = state_index(&state) {
                if let Ok(conn) = index.lock() {
                    let _ = conn.index_file(&root, &rel_str);
                }
            }
        }
    }
    Ok(removed)
}

/// 创建新库
#[tauri::command]
fn vault_create(state: tauri::State<AppState>, path: String) -> Result<Vec<FileNode>, String> {
    let root = PathBuf::from(&path);
    init_vault(&state, root.clone())?;
    storage::list_tree(&root)
}

/// 打开已有库
#[tauri::command]
fn vault_open(state: tauri::State<AppState>, path: String) -> Result<Vec<FileNode>, String> {
    let root = PathBuf::from(&path);
    storage::validate_vault(&root)?;
    storage::create_vault(&root)?; // 补齐缺失的目录
    let _ = storage::auto_backup(&root);
    let db_path = root.join(".appdata").join("index.db");
    let db = IndexDb::open(&db_path)?;
    db.full_index(&root)?;
    let db = Arc::new(Mutex::new(db));
    *state.index.lock().unwrap() = Some(db.clone());
    *state.vault_root.lock().unwrap() = Some(root.clone());
    *state.watcher.lock().unwrap() = Some(watcher::VaultWatcher::spawn(root.clone(), db).map_err(|e| e.to_string())?);
    storage::list_tree(&root)
}

/// 获取当前库文件树
#[tauri::command]
fn vault_tree(state: tauri::State<AppState>) -> Result<Vec<FileNode>, String> {
    let root = state_vault(&state)?;
    storage::list_tree(&root)
}

/// 读取笔记内容
#[tauri::command]
fn file_read(state: tauri::State<AppState>, rel_path: String) -> Result<String, String> {
    let root = state_vault(&state)?;
    storage::read_file(&root, &rel_path)
}

/// 保存笔记内容（写文件 + 版本历史 + 增量更新索引）
#[tauri::command]
fn file_save(state: tauri::State<AppState>, rel_path: String, content: String) -> Result<(), String> {
    let root = state_vault(&state)?;
    // 版本历史：保存旧内容
    if let Ok(old) = storage::read_file(&root, &rel_path) {
        if old != content {
            let _ = history::save_version(&root, &rel_path, &old);
        }
    }
    storage::write_file(&root, &rel_path, &content)?;
    if let Ok(index) = state_index(&state) {
        if let Ok(conn) = index.lock() {
            let _ = conn.index_file(&root, &rel_path);
        }
    }
    Ok(())
}

/// 前端错误上报：追加写入 vault/.appdata/error.log（诊断用）
#[tauri::command]
fn log_error(state: tauri::State<AppState>, msg: String, stack: String) -> Result<(), String> {
    let root = state_vault(&state)?;
    let dir = root.join(".appdata");
    if let Ok(()) = std::fs::create_dir_all(&dir) {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("error.log"))
        {
            let _ = writeln!(
                f,
                "[{}] {}\n    {}\n",
                chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
                msg,
                stack
            );
        }
    }
    Ok(())
}

/// 创建新笔记
#[tauri::command]
fn note_create(
    state: tauri::State<AppState>,
    title: String,
    folder: Option<String>,
) -> Result<String, String> {
    let root = state_vault(&state)?;
    let rel = storage::create_note(&root, &title, folder.as_deref())?;
    if let Ok(index) = state_index(&state) {
        if let Ok(conn) = index.lock() {
            let _ = conn.index_file(&root, &rel);
        }
    }
    Ok(rel)
}

/// 重命名/移动笔记
#[tauri::command]
fn note_rename(
    state: tauri::State<AppState>,
    old_rel: String,
    new_rel: String,
) -> Result<(), String> {
    let root = state_vault(&state)?;
    let index = state_index(&state)?;
    let conn = index.lock().unwrap();
    conn.rename_note(&root, &old_rel, &new_rel)
}

/// 删除笔记（移入回收站）
#[tauri::command]
fn note_delete(state: tauri::State<AppState>, rel_path: String) -> Result<(), String> {
    let root = state_vault(&state)?;
    storage::delete_file(&root, &rel_path)?;
    if let Ok(index) = state_index(&state) {
        if let Ok(conn) = index.lock() {
            let _ = conn.index_file(&root, &rel_path);
        }
    }
    Ok(())
}

#[tauri::command]
fn trash_list(state: tauri::State<AppState>) -> Result<Vec<storage::TrashItem>, String> {
    storage::list_trash(&state_vault(&state)?)
}

#[tauri::command]
fn trash_restore(state: tauri::State<AppState>, id: String) -> Result<String, String> {
    let root = state_vault(&state)?;
    let path = storage::restore_trash(&root, &id)?;
    if storage::has_note_extension(std::path::Path::new(&path)) {
        state_index(&state)?.lock().unwrap().index_file(&root, &path)?;
    }
    Ok(path)
}

/// 清空回收站（永久删除），返回删除条目数
#[tauri::command]
fn trash_clear(state: tauri::State<AppState>) -> Result<usize, String> {
    storage::clear_trash(&state_vault(&state)?)
}

/// 永久删除回收站中的单个条目
#[tauri::command]
fn trash_delete(state: tauri::State<AppState>, id: String) -> Result<(), String> {
    storage::delete_trash_item(&state_vault(&state)?, &id)
}

/// 列出全部页面
#[tauri::command]
fn notes_list(state: tauri::State<AppState>) -> Result<Vec<PageInfo>, String> {
    let index = state_index(&state)?;
    let conn = index.lock().unwrap();
    conn.list_pages()
}

/// 全局搜索
#[tauri::command]
fn search(
    state: tauri::State<AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<SearchHit>, String> {
    let index = state_index(&state)?;
    let conn = index.lock().unwrap();
    conn.search(&query, limit.unwrap_or(50))
}

/// 反向链接
#[tauri::command]
fn backlinks(state: tauri::State<AppState>, title: String) -> Result<Vec<Backlink>, String> {
    let index = state_index(&state)?;
    let conn = index.lock().unwrap();
    conn.backlinks(&title)
}

/// 出链（正链接）：当前文档引用了谁
#[tauri::command]
fn links_out(state: tauri::State<AppState>, path: String) -> Result<Vec<Backlink>, String> {
    let index = state_index(&state)?;
    let conn = index.lock().unwrap();
    conn.outlinks(&path)
}

/// 链接自动补全建议
#[tauri::command]
fn link_suggest(
    state: tauri::State<AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<String>, String> {
    let index = state_index(&state)?;
    let conn = index.lock().unwrap();
    conn.suggest(&query, limit.unwrap_or(10))
}

/// 插件命令定义（声明式）
#[derive(Serialize, Clone, Debug)]
pub struct PluginCommand {
    pub id: String,
    pub title: String,
    pub action: String, // "insert_text" | "open_url" | "run_search"
    pub text: Option<String>,
}

/// 插件清单
#[derive(Serialize, Clone, Debug)]
pub struct PluginManifest {
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub kind: String, // "theme" | "command" | "both"
    pub theme_css: Option<String>,
    pub commands: Vec<PluginCommand>,
}

/// 插件信息（含所在目录名）
#[derive(Serialize, Clone, Debug)]
pub struct PluginInfo {
    pub dir: String,
    pub manifest: PluginManifest,
}

/// 列出插件目录（vault/plugins/*/manifest.json）
#[tauri::command]
fn plugins_list(state: tauri::State<AppState>) -> Result<Vec<PluginInfo>, String> {
    let root = state_vault(&state)?;
    let plugins_dir = root.join("plugins");
    let mut out = Vec::new();
    if plugins_dir.is_dir() {
        let entries = std::fs::read_dir(&plugins_dir).map_err(|e| e.to_string())?;
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            let dir_name = p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
            if dir_name.starts_with('.') {
                continue;
            }
            let manifest_path = p.join("manifest.json");
            if !manifest_path.is_file() {
                continue;
            }
            if let Ok(raw) = std::fs::read_to_string(&manifest_path) {
                if let Ok(m) = serde_json::from_str::<serde_json::Value>(&raw) {
                    let manifest = PluginManifest {
                        name: m.get("name").and_then(|v| v.as_str()).unwrap_or(&dir_name).to_string(),
                        version: m.get("version").and_then(|v| v.as_str()).unwrap_or("0.1.0").to_string(),
                        description: m.get("description").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        author: m.get("author").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        kind: m.get("type").and_then(|v| v.as_str()).unwrap_or("command").to_string(),
                        theme_css: m.get("themeCss").and_then(|v| v.as_str()).map(|s| s.to_string()),
                        commands: m
                            .get("commands")
                            .and_then(|v| v.as_array())
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|c| {
                                        Some(PluginCommand {
                                            id: c.get("id")?.as_str()?.to_string(),
                                            title: c.get("title")?.as_str()?.to_string(),
                                            action: c.get("action")?.as_str()?.to_string(),
                                            text: c.get("text").and_then(|t| t.as_str()).map(|s| s.to_string()),
                                        })
                                    })
                                    .collect()
                            })
                            .unwrap_or_default(),
                    };
                    out.push(PluginInfo { dir: dir_name, manifest });
                }
            }
        }
    }
    out.sort_by(|a, b| a.manifest.name.cmp(&b.manifest.name));
    Ok(out)
}

/// 读取插件主题 CSS
#[tauri::command]
fn plugin_read_theme(state: tauri::State<AppState>, dir: String, filename: String) -> Result<String, String> {
    let root = state_vault(&state)?;
    let base = root.join("plugins").join(&dir);
    if !base.starts_with(root.join("plugins")) {
        return Err("非法插件路径".into());
    }
    let clean = filename.replace('\\', "/");
    let clean = clean.trim_start_matches('/');
    let file = base.join(clean);
    if !file.starts_with(&base) {
        return Err("非法文件路径".into());
    }
    std::fs::read_to_string(&file).map_err(|e| format!("读取主题失败: {}", e))
}

/// 读取插件脚本（用于 Worker 沙箱）
#[tauri::command]
fn plugin_read_script(state: tauri::State<AppState>, dir: String, filename: String) -> Result<String, String> {
    let root = state_vault(&state)?;
    let base = root.join("plugins").join(&dir);
    if !base.starts_with(root.join("plugins")) {
        return Err("非法插件路径".into());
    }
    let clean = filename.replace('\\', "/");
    let clean = clean.trim_start_matches('/');
    let file = base.join(clean);
    if !file.starts_with(&base) {
        return Err("非法文件路径".into());
    }
    std::fs::read_to_string(&file).map_err(|e| format!("读取插件脚本失败: {}", e))
}

/// 读取同步配置
#[tauri::command]
fn sync_config_get(state: tauri::State<AppState>) -> Result<sync::SyncConfig, String> {
    let root = state_vault(&state)?;
    sync::read_config(&root)
}

/// 保存同步配置
#[tauri::command]
fn sync_config_save(state: tauri::State<AppState>, config: sync::SyncConfig) -> Result<(), String> {
    let root = state_vault(&state)?;
    sync::save_config(&root, &config)
}

/// 测试 WebDAV 连接
#[tauri::command]
fn sync_test(state: tauri::State<AppState>, config: sync::SyncConfig) -> Result<sync::SyncResult, String> {
    let root = state_vault(&state)?;
    sync::save_config(&root, &config)?;
    Ok(sync::test_connection(&config))
}

/// 推送到 WebDAV
#[tauri::command]
fn sync_push(state: tauri::State<AppState>, config: sync::SyncConfig) -> Result<sync::SyncResult, String> {
    let root = state_vault(&state)?;
    sync::save_config(&root, &config)?;
    Ok(sync::sync_push(&root, &config))
}

/// 从 WebDAV 拉取
#[tauri::command]
fn sync_pull(state: tauri::State<AppState>, config: sync::SyncConfig) -> Result<sync::SyncResult, String> {
    let root = state_vault(&state)?;
    sync::save_config(&root, &config)?;
    let result = sync::sync_pull(&root, &config);
    // 拉取后重建索引与文件树
    if let Ok(index) = state_index(&state) {
        if let Ok(conn) = index.lock() {
            let _ = conn.full_index(&root);
        }
    }
    Ok(result)
}

/// 版本历史：列出
#[tauri::command]
fn history_list(state: tauri::State<AppState>, rel_path: String) -> Result<Vec<history::VersionInfo>, String> {
    let root = state_vault(&state)?;
    history::list_versions(&root, &rel_path)
}

/// 版本历史：读取
#[tauri::command]
fn history_read(state: tauri::State<AppState>, rel_path: String, timestamp: String) -> Result<String, String> {
    let root = state_vault(&state)?;
    history::read_version(&root, &rel_path, &timestamp)
}

/// 版本历史：恢复
#[tauri::command]
fn history_restore(state: tauri::State<AppState>, rel_path: String, timestamp: String) -> Result<(), String> {
    let root = state_vault(&state)?;
    history::read_version(&root, &rel_path, &timestamp)?;
    if let Ok(old) = storage::read_file(&root, &rel_path) {
        history::save_version(&root, &rel_path, &old)?;
    }
    history::restore_version(&root, &rel_path, &timestamp)?;
    if let Ok(index) = state_index(&state) {
        index.lock().unwrap().index_file(&root, &rel_path)?;
    }
    Ok(())
}

/// 导入本地文件到 assets（返回相对路径 + base64 数据 URL）
#[tauri::command]
fn file_import(state: tauri::State<AppState>, source: String, kind: String) -> Result<serde_json::Value, String> {
    let root = state_vault(&state)?;
    let src = std::path::PathBuf::from(&source);
    if !src.is_file() {
        return Err(format!("文件不存在: {}", source));
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("bin")
        .to_lowercase();
    // 确定目标目录：图片 → assets/images，其他 → assets/files
    let subdir = if kind == "image" { "images" } else { "files" };
    let dir = root.join("assets").join(subdir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let fname = src.file_name().and_then(|s| s.to_str()).unwrap_or("file");
    let mut dest = dir.join(fname);
    let stem = dest.file_stem().and_then(|s| s.to_str()).unwrap_or("file").to_string();
    let mut i = 1;
    while dest.exists() {
        dest = dir.join(format!("{} ({}).{}", stem, i, ext));
        i += 1;
    }
    std::fs::copy(&src, &dest).map_err(|e| format!("复制失败: {}", e))?;
    let rel = dest
        .strip_prefix(&root)
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .replace('\\', "/");
    // 转 base64（图片直接内嵌，避免自定义协议复杂度）
    let bytes = std::fs::read(&dest).map_err(|e| e.to_string())?;
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    };
    let b64 = base64_encode(&bytes);
    Ok(serde_json::json!({
        "path": rel,
        "dataUrl": format!("data:{};base64,{}", mime, b64),
        "mime": mime,
        "size": bytes.len(),
    }))
}

/// 简易 base64 编码
fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n as usize & 63] as char } else { '=' });
    }
    out
}

/// 列出模板目录中的模板名（templates/*.md）
#[tauri::command]
fn templates_list(state: tauri::State<AppState>) -> Result<Vec<String>, String> {
    let root = state_vault(&state)?;
    let tpl_dir = root.join("templates");
    let mut out = Vec::new();
    if tpl_dir.is_dir() {
        let entries = std::fs::read_dir(&tpl_dir).map_err(|e| e.to_string())?;
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
                if ext.eq_ignore_ascii_case("md") {
                    if let Some(name) = p.file_stem().and_then(|s| s.to_str()) {
                        out.push(name.to_string());
                    }
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

/// 读取模板内容
#[tauri::command]
fn template_read(state: tauri::State<AppState>, name: String) -> Result<String, String> {
    let root = state_vault(&state)?;
    // 防路径穿越
    let clean = name.replace('\\', "/").trim_start_matches('/').to_string();
    let full = root.join("templates").join(&clean);
    if !full.starts_with(root.join("templates")) {
        return Err("非法模板名".into());
    }
    let path = full.with_extension("md");
    std::fs::read_to_string(&path).map_err(|e| format!("读取模板失败: {}", e))
}

/// 知识图谱数据
#[tauri::command]
fn graph_data(state: tauri::State<AppState>) -> Result<GraphData, String> {
    let index = state_index(&state)?;
    let conn = index.lock().unwrap();
    conn.graph_data()
}

/// 页面元信息
#[tauri::command]
fn page_info(state: tauri::State<AppState>, path: String) -> Result<Option<PageInfo>, String> {
    let index = state_index(&state)?;
    let conn = index.lock().unwrap();
    conn.page_info(&path)
}

/* ================= 本机协作服务端管理 ================= */

const SERVER_PORT: u16 = 8765;

#[derive(Serialize, Clone)]
struct ServerStatus {
    running: bool,
    port: u16,
    ips: Vec<String>,
}

/// 获取本机局域网 IPv4（UDP 连接法，不实际发包）
fn lan_ips() -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(socket) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = socket.local_addr() {
                out.push(addr.ip().to_string());
            }
        }
    }
    if out.is_empty() {
        out.push("127.0.0.1".to_string());
    }
    out
}

/// 定位 server 目录（含 server.js）
fn find_server_dir() -> Option<PathBuf> {
    // dev：CARGO_MANIFEST_DIR/../server
    if let Ok(manifest) = std::env::var("CARGO_MANIFEST_DIR") {
        let p = PathBuf::from(manifest).join("../server");
        if p.join("server.js").exists() {
            return Some(p);
        }
    }
    // 打包后：exe 同级 server/
    if let Ok(exe) = std::env::current_exe() {
        let p = exe.parent().unwrap_or(std::path::Path::new(".")).join("server");
        if p.join("server.js").exists() {
            return Some(p);
        }
    }
    None
}

/// 定位 node 可执行文件
fn find_node() -> Option<PathBuf> {
    if std::process::Command::new("node")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
    {
        return Some(PathBuf::from("node"));
    }
    for cand in [
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
    ] {
        let p = PathBuf::from(cand);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

fn port_open() -> bool {
    std::net::TcpStream::connect_timeout(
        &format!("127.0.0.1:{SERVER_PORT}").parse().unwrap(),
        Duration::from_millis(300),
    )
    .is_ok()
}

fn server_running(state: &AppState) -> bool {
    let mut guard = state.server_child.lock().unwrap();
    if let Some(child) = guard.as_mut() {
        if child.try_wait().map(|s| s.is_none()).unwrap_or(false) {
            return true;
        }
    }
    port_open()
}

/// 查询本机服务端状态
#[tauri::command]
fn server_status(state: tauri::State<AppState>) -> ServerStatus {
    ServerStatus {
        running: server_running(&state),
        port: SERVER_PORT,
        ips: lan_ips(),
    }
}

/// 启动本机服务端（后台运行 node server.js）
#[tauri::command]
fn server_start(state: tauri::State<AppState>) -> Result<ServerStatus, String> {
    if server_running(&state) {
        return Ok(ServerStatus {
            running: true,
            port: SERVER_PORT,
            ips: lan_ips(),
        });
    }
    let dir = find_server_dir().ok_or_else(|| "未找到 server/ 目录（server.js 不存在）".to_string())?;
    let node = find_node().ok_or_else(|| "未找到 node 运行时，请先安装 Node.js".to_string())?;
    let child = std::process::Command::new(&node)
        .arg("server.js")
        .current_dir(&dir)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("启动服务端失败: {e}"))?;
    *state.server_child.lock().unwrap() = Some(child);
    // 等待端口就绪（最多 3 秒）
    for _ in 0..30 {
        if port_open() {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(ServerStatus {
        running: server_running(&state),
        port: SERVER_PORT,
        ips: lan_ips(),
    })
}

/// 停止本机服务端
#[tauri::command]
fn server_stop(state: tauri::State<AppState>) -> Result<ServerStatus, String> {
    let mut guard = state.server_child.lock().unwrap();
    if let Some(mut child) = guard.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    drop(guard);
    std::thread::sleep(Duration::from_millis(200));
    Ok(ServerStatus {
        running: server_running(&state),
        port: SERVER_PORT,
        ips: lan_ips(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            vault_root: Mutex::new(None),
            index: Mutex::new(None),
            watcher: Mutex::new(None),
            server_child: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            vault_create,
            vault_open,
            vault_tree,
            file_read,
            file_save,
            log_error,
            note_create,
            note_rename,
            note_delete,
            trash_list,
            trash_restore,
            trash_clear,
            trash_delete,
            notes_list,
            search,
            backlinks,
            links_out,
            link_suggest,
            page_info,
            graph_data,
            server_status,
            server_start,
            server_stop,            templates_list,
            template_read,
            plugins_list,
            plugin_read_theme,
            plugin_read_script,
            sync_config_get,
            sync_config_save,
            sync_test,
            sync_push,
            sync_pull,
            history_list,
            history_read,
            history_restore,
            file_import,
            tag_remove
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
