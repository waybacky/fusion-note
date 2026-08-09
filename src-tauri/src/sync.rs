use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// 同步配置
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct SyncConfig {
    pub url: String,
    pub username: String,
    pub password: String,
    pub last_sync: String,
    /// 端到端加密：上传前用 AES-256-GCM 加密 zip
    pub encrypt: bool,
    /// 加密密码（仅存本地 sync.json）
    pub encrypt_password: String,
}

/// 同步结果状态
#[derive(Serialize, Clone, Debug)]
pub struct SyncResult {
    pub ok: bool,
    pub message: String,
}

const CONFIG_FILE: &str = "sync.json";
const REMOTE_FILE: &str = "fusion-note-vault.zip";

fn config_path(root: &Path) -> PathBuf {
    root.join(".appdata").join(CONFIG_FILE)
}

/// 读取同步配置
pub fn read_config(root: &Path) -> Result<SyncConfig, String> {
    let p = config_path(root);
    if !p.is_file() {
        return Ok(SyncConfig::default());
    }
    let raw = fs::read_to_string(&p).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| format!("配置解析失败: {}", e))
}

/// 保存同步配置
pub fn save_config(root: &Path, cfg: &SyncConfig) -> Result<(), String> {
    let p = config_path(root);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let raw = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&p, raw).map_err(|e| e.to_string())
}

fn client() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .map_err(|e| format!("HTTP 客户端创建失败: {}", e))
}

fn remote_url(cfg: &SyncConfig) -> String {
    let base = cfg.url.trim_end_matches('/').to_string();
    if base.is_empty() {
        return REMOTE_FILE.to_string();
    }
    format!("{}/{}", base, REMOTE_FILE)
}

/// 测试连接
pub fn test_connection(cfg: &SyncConfig) -> SyncResult {
    if cfg.url.trim().is_empty() {
        return SyncResult { ok: false, message: "请先填写 WebDAV 地址".into() };
    }
    let c = match client() {
        Ok(c) => c,
        Err(e) => return SyncResult { ok: false, message: e },
    };
    let resp = c
        .get(cfg.url.trim_end_matches('/'))
        .basic_auth(&cfg.username, Some(&cfg.password))
        .send();
    match resp {
        Ok(r) if r.status().is_success() || r.status().as_u16() == 401 || r.status().as_u16() == 405 => {
            SyncResult { ok: true, message: format!("连接成功（HTTP {}）", r.status()) }
        }
        Ok(r) => SyncResult { ok: false, message: format!("连接失败（HTTP {}）", r.status()) },
        Err(e) => SyncResult { ok: false, message: format!("连接失败: {}", e) },
    }
}

/// 打包 vault 中所有笔记（排除隐藏目录）到内存 zip
fn pack_vault(root: &Path) -> Result<Vec<u8>, String> {
    crate::storage::pack_vault_zip(root)
}

/// ---- 端到端加密（AES-256-GCM）----
const ENC_MAGIC: &[u8] = b"FNENC1";

/// 由密码派生 AES-256 密钥（SHA-256）
fn derive_key(password: &str) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(password.as_bytes());
    hasher.finalize().into()
}

/// 加密：magic(6) || nonce(12) || ciphertext+tag
pub fn encrypt_bytes(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    use aes_gcm::aead::{Aead, KeyInit};
    use aes_gcm::{Aes256Gcm, Nonce};
    use rand::RngCore;
    let key = derive_key(password);
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let mut nonce = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce);
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce), data)
        .map_err(|e| format!("加密失败: {}", e))?;
    let mut out = Vec::with_capacity(ENC_MAGIC.len() + nonce.len() + ct.len());
    out.extend_from_slice(ENC_MAGIC);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// 解密：识别 magic，取 nonce 后解密
pub fn decrypt_bytes(data: &[u8], password: &str) -> Result<Vec<u8>, String> {
    use aes_gcm::aead::{Aead, KeyInit};
    use aes_gcm::{Aes256Gcm, Nonce};
    if !data.starts_with(ENC_MAGIC) {
        return Err("数据不是加密格式（可能未加密或格式损坏）".into());
    }
    let rest = &data[ENC_MAGIC.len()..];
    if rest.len() < 12 {
        return Err("加密数据不完整".into());
    }
    let (nonce, ct) = rest.split_at(12);
    let key = derive_key(password);
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    cipher
        .decrypt(Nonce::from_slice(nonce), ct)
        .map_err(|_| "解密失败：加密密码错误或数据已损坏".into())
}

/// 从 zip 读取所有条目
fn unpack_vault(data: &[u8]) -> Result<Vec<(String, String, u64)>, String> {
    let cursor = std::io::Cursor::new(data);
    let mut archive = zip::ZipArchive::new(cursor).map_err(|e| format!("zip 解析失败: {}", e))?;
    let mut out = Vec::new();
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_string();
        if entry.is_dir() {
            continue;
        }
        let mut content = String::new();
        entry.read_to_string(&mut content).map_err(|e| format!("读取条目 {}: {}", name, e))?;
        let mtime = entry
            .last_modified()
            .map(|dt| {
                let unix = chrono::NaiveDate::from_ymd_opt(dt.year() as i32, dt.month() as u32, dt.day() as u32)
                    .and_then(|d| d.and_hms_opt(dt.hour() as u32, dt.minute() as u32, dt.second() as u32))
                    .map(|t| t.and_utc().timestamp())
                    .unwrap_or(0);
                if unix > 0 { unix as u64 } else { 0 }
            })
            .unwrap_or(0);
        out.push((name, content, mtime));
    }
    Ok(out)
}

/// 推送：打包全部笔记上传为 vault.zip
pub fn sync_push(root: &Path, cfg: &SyncConfig) -> SyncResult {
    if cfg.url.trim().is_empty() {
        return SyncResult { ok: false, message: "请先填写 WebDAV 地址".into() };
    }
    let data = match pack_vault(root) {
        Ok(d) => d,
        Err(e) => return SyncResult { ok: false, message: e },
    };
    // 端到端加密
    let payload = if cfg.encrypt {
        if cfg.encrypt_password.is_empty() {
            return SyncResult { ok: false, message: "已开启加密但未设置加密密码".into() };
        }
        match encrypt_bytes(&data, &cfg.encrypt_password) {
            Ok(e) => e,
            Err(e) => return SyncResult { ok: false, message: e },
        }
    } else {
        data
    };
    let c = match client() {
        Ok(c) => c,
        Err(e) => return SyncResult { ok: false, message: e },
    };
    let resp = c
        .put(remote_url(cfg))
        .basic_auth(&cfg.username, Some(&cfg.password))
        .header("Content-Type", if cfg.encrypt { "application/octet-stream" } else { "application/zip" })
        .body(payload)
        .send();
    match resp {
        Ok(r) if r.status().is_success() => {
            SyncResult { ok: true, message: format!("已上传 {} 篇笔记（HTTP {}）", file_count(root), r.status()) }
        }
        Ok(r) => SyncResult { ok: false, message: format!("上传失败（HTTP {}）", r.status()) },
        Err(e) => SyncResult { ok: false, message: format!("上传失败: {}", e) },
    }
}

fn file_count(root: &Path) -> usize {
    crate::storage::collect_note_files(root).len()
}

/// 拉取：下载 vault.zip 并与本地合并
/// 合并规则：远端文件较新 → 覆盖（本地副本保留到 .trash）；本地较新 → 跳过；仅一方存在 → 复制
pub fn sync_pull(root: &Path, cfg: &SyncConfig) -> SyncResult {
    if cfg.url.trim().is_empty() {
        return SyncResult { ok: false, message: "请先填写 WebDAV 地址".into() };
    }
    let c = match client() {
        Ok(c) => c,
        Err(e) => return SyncResult { ok: false, message: e },
    };
    let resp = c
        .get(remote_url(cfg))
        .basic_auth(&cfg.username, Some(&cfg.password))
        .send();
    let data = match resp {
        Ok(r) if r.status().is_success() => match r.bytes() {
            Ok(b) => b.to_vec(),
            Err(e) => return SyncResult { ok: false, message: format!("下载失败: {}", e) },
        },
        Ok(r) => return SyncResult { ok: false, message: format!("下载失败（HTTP {}）", r.status()) },
        Err(e) => return SyncResult { ok: false, message: format!("下载失败: {}", e) },
    };
    // 端到端解密
    let plain = if cfg.encrypt {
        if cfg.encrypt_password.is_empty() {
            return SyncResult { ok: false, message: "已开启加密但未设置加密密码".into() };
        }
        match decrypt_bytes(&data, &cfg.encrypt_password) {
            Ok(p) => p,
            Err(e) => return SyncResult { ok: false, message: e },
        }
    } else {
        data
    };
    let entries = match unpack_vault(&plain) {
        Ok(e) => e,
        Err(e) => return SyncResult { ok: false, message: e },
    };

    let mut applied = 0usize;
    let mut skipped = 0usize;
    let mut conflicts = 0usize;
    for (name, content, remote_mtime) in entries {
        // 跳过非笔记文件
        if !name.ends_with(".md") && !name.ends_with(".markdown") && !name.ends_with(".txt") {
            continue;
        }
        let full = root.join(&name);
        let local_mtime = full
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        if full.exists() {
            // 内容相同 → 跳过（避免无谓覆盖与 mtime 误判）
            let local_content = fs::read_to_string(&full).unwrap_or_default();
            if local_content == content {
                skipped += 1;
                continue;
            }
            if remote_mtime > local_mtime {
                // 远端较新：本地旧版先存到 .trash 再覆盖
                let trash = root.join(".trash");
                fs::create_dir_all(&trash).ok();
                let fname = full.file_name().and_then(|s| s.to_str()).unwrap_or("conflict");
                let backup = trash.join(format!("{}.conflict-{}", fname, now_unix()));
                fs::rename(&full, &backup).ok();
                conflicts += 1;
                if let Some(parent) = full.parent() {
                    fs::create_dir_all(parent).ok();
                }
                fs::write(&full, &content).ok();
                applied += 1;
            } else {
                skipped += 1;
            }
        } else {
            if let Some(parent) = full.parent() {
                fs::create_dir_all(parent).ok();
            }
            fs::write(&full, &content).ok();
            applied += 1;
        }
    }
    SyncResult {
        ok: true,
        message: format!("同步完成：应用 {} 篇，跳过 {} 篇，冲突备份 {} 份", applied, skipped, conflicts),
    }
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fn_sync_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_pack_unpack_roundtrip() {
        let dir = tmpdir();
        crate::storage::create_vault(&dir).unwrap();
        fs::write(dir.join("a.md"), "# A\n内容").unwrap();
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("sub/b.md"), "# B\n[[a]]").unwrap();
        // .appdata 应被排除
        fs::write(dir.join(".appdata/secret.md"), "隐藏").unwrap();

        let packed = pack_vault(&dir).unwrap();
        assert!(!packed.is_empty());
        let entries = unpack_vault(&packed).unwrap();
        let names: Vec<&String> = entries.iter().map(|(n, _, _)| n).collect();
        assert!(names.contains(&&"a.md".to_string()));
        assert!(names.contains(&&"sub/b.md".to_string()));
        assert!(!names.contains(&&".appdata/secret.md".to_string()));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_config_roundtrip() {
        let dir = tmpdir();
        crate::storage::create_vault(&dir).unwrap();
        let cfg = SyncConfig {
            url: "https://example.com/dav/".into(),
            username: "user".into(),
            password: "pass".into(),
            last_sync: String::new(),
            encrypt: false,
            encrypt_password: String::new(),
        };
        save_config(&dir, &cfg).unwrap();
        let read = read_config(&dir).unwrap();
        assert_eq!(read.url, cfg.url);
        assert_eq!(read.username, "user");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_encrypt_roundtrip() {
        let data = "# 测试笔记\n[[链接]]\n中文内容".as_bytes();
        let enc = encrypt_bytes(data, "my-secret-密码").unwrap();
        // 密文含 magic、不包含明文
        assert!(enc.starts_with(ENC_MAGIC));
        assert!(!String::from_utf8_lossy(&enc).contains("测试笔记"));
        // 两次加密 nonce 不同 → 密文不同
        let enc2 = encrypt_bytes(data, "my-secret-密码").unwrap();
        assert_ne!(enc, enc2);
        let dec = decrypt_bytes(&enc, "my-secret-密码").unwrap();
        assert_eq!(dec, data);
        fs::remove_dir_all(tmpdir()).ok();
    }

    #[test]
    fn test_encrypt_wrong_password() {
        let data = "secret".as_bytes();
        let enc = encrypt_bytes(data, "correct-password").unwrap();
        let err = decrypt_bytes(&enc, "wrong-password").unwrap_err();
        assert!(err.contains("解密失败"));
    }
}

