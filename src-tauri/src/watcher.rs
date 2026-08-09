use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::Mutex;
use std::time::Duration;

use crate::index::IndexDb;

/// 文件系统监听器：vault 变化时增量更新索引
pub struct VaultWatcher {
    _watcher: RecommendedWatcher,
}

impl VaultWatcher {
    pub fn spawn(root: PathBuf, index: Arc<Mutex<IndexDb>>) -> Result<Self, String> {
        let (tx, rx) = std::sync::mpsc::channel::<Event>();
        let mut watcher =
            notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
                if let Ok(ev) = res {
                    let _ = tx.send(ev);
                }
            })
            .map_err(|e| e.to_string())?;

        let watcher_root = root.clone();
        watcher
            .watch(&watcher_root, RecursiveMode::Recursive)
            .map_err(|e| e.to_string())?;
        // 忽略 .appdata / .trash 等内部目录的抖动
        watcher
            .configure(Config::default().with_poll_interval(Duration::from_millis(500)))
            .ok();

        // 事件处理线程：防抖聚合
        std::thread::spawn(move || {
            let mut pending: Vec<PathBuf> = Vec::new();
            let mut full_reindex = false;
            let mut last_ts = std::time::Instant::now();
            loop {
                match rx.recv_timeout(Duration::from_millis(250)) {
                    Ok(ev) => {
                        let removed = matches!(ev.kind, EventKind::Remove(_));
                        let relevant = match ev.kind {
                            EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_) => true,
                            _ => false,
                        };
                        if !relevant {
                            continue;
                        }
                        for p in ev.paths {
                            let rel = p.strip_prefix(&watcher_root).ok();
                            let Some(rel) = rel else { continue };
                            let rel_str = rel.to_string_lossy().replace('\\', "/");
                            // 跳过内部目录
                            if rel_str.starts_with(".appdata")
                                || rel_str.starts_with(".trash")
                                || rel_str.starts_with(".git")
                            {
                                continue;
                            }
                            if crate::storage::has_note_extension(&p) {
                                pending.push(p.clone());
                            } else if removed {
                                full_reindex = true;
                            } else { continue; }
                            last_ts = std::time::Instant::now();
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                        if (full_reindex || !pending.is_empty()) && last_ts.elapsed() >= Duration::from_millis(300) {
                            if let Ok(index) = index.lock() {
                                if full_reindex {
                                    let _ = index.full_index(&watcher_root);
                                    pending.clear();
                                    full_reindex = false;
                                } else {
                                    for p in pending.drain(..) {
                                        if let Ok(rel) = p.strip_prefix(&watcher_root) {
                                            let rel_str = rel.to_string_lossy().replace('\\', "/");
                                            let _ = index.index_file(&watcher_root, &rel_str);
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        Ok(VaultWatcher { _watcher: watcher })
    }
}
