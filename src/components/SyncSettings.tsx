import { useEffect, useState } from "react";
import { X, CloudUpload, CloudDownload, Plug, Loader2, Cloud } from "lucide-react";
import { api, SyncConfig, SyncResult } from "../api";
import { useVaultStore } from "../store/vault";

interface Props {
  onClose: () => void;
  /** 内嵌模式：不带遮罩，用于设置面板内页面切换 */
  embedded?: boolean;
}

const EMPTY: SyncConfig = { url: "", username: "", password: "", last_sync: "", encrypt: false, encrypt_password: "" };

/**
 * 同步设置：WebDAV 配置 + 测试连接 + 推送/拉取
 */
export default function SyncSettings({ onClose, embedded }: Props) {
  const [cfg, setCfg] = useState<SyncConfig>(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<SyncResult | null>(null);

  useEffect(() => {
    api.syncConfigGet().then((c) => setCfg({ ...EMPTY, ...c })).catch(() => {});
  }, []);

  const run = async (action: "test" | "push" | "pull") => {
    setBusy(action);
    setResult(null);
    try {
      let r: SyncResult;
      if (action === "test") r = await api.syncTest(cfg);
      else if (action === "push") {
        r = await api.syncPush(cfg);
        if (r.ok) {
          await useVaultStore.getState().refreshPages();
        }
      } else {
        r = await api.syncPull(cfg);
        if (r.ok) {
          await useVaultStore.getState().refreshTree();
          await useVaultStore.getState().refreshPages();
        }
      }
      setResult(r);
    } catch (e) {
      setResult({ ok: false, message: String(e) });
    } finally {
      setBusy(null);
    }
  };

  const modal = (
    <div className="modal sync-modal">
        <div className="modal-header">
          <span className="modal-title">
            <Cloud size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
            云同步（WebDAV）
          </span>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          <p className="sync-hint">
            将整个笔记库打包为 zip 快照同步到任意 WebDAV 服务器（Nextcloud / 坚果云 / 自建）。
            支持任意本地优先场景下的安全备份与多设备同步。
          </p>
          <label className="row-editor-label">WebDAV 地址（目录 URL）</label>
          <input
            className="modal-input"
            placeholder="https://example.com/dav/fusion-note/"
            value={cfg.url}
            onChange={(e) => setCfg({ ...cfg, url: e.target.value })}
          />
          <div style={{ display: "flex", gap: 8 }}>
            <div style={{ flex: 1 }}>
              <label className="row-editor-label">用户名</label>
              <input
                className="modal-input"
                placeholder="用户名"
                value={cfg.username}
                onChange={(e) => setCfg({ ...cfg, username: e.target.value })}
              />
            </div>
            <div style={{ flex: 1 }}>
              <label className="row-editor-label">密码</label>
              <input
                className="modal-input"
                type="password"
                placeholder="密码"
                value={cfg.password}
                onChange={(e) => setCfg({ ...cfg, password: e.target.value })}
              />
            </div>
          </div>

          <div className="encrypt-section">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={cfg.encrypt}
                onChange={(e) => setCfg({ ...cfg, encrypt: e.target.checked })}
              />
              <span>端到端加密（AES-256-GCM）</span>
            </label>
            <p className="sync-hint">
              开启后，上传到服务器/云盘的 zip 将使用 AES-256 加密，服务器只能看到密文。
              加密密码不会上传，请务必牢记 —— 忘记密码将无法恢复数据。
            </p>
            {cfg.encrypt && (
              <div style={{ flex: 1 }}>
                <label className="row-editor-label">加密密码（保存在本地）</label>
                <input
                  className="modal-input"
                  type="password"
                  placeholder="设置加密密码"
                  value={cfg.encrypt_password}
                  onChange={(e) => setCfg({ ...cfg, encrypt_password: e.target.value })}
                />
              </div>
            )}
          </div>

          <div className="sync-actions">
            <button className="btn-secondary" disabled={!!busy} onClick={() => run("test")}>
              {busy === "test" ? <Loader2 size={14} className="spin" /> : <Plug size={14} />}
              测试连接
            </button>
            <button className="btn-primary" disabled={!!busy} onClick={() => run("push")}>
              {busy === "push" ? <Loader2 size={14} className="spin" /> : <CloudUpload size={14} />}
              推送（上传）
            </button>
            <button className="btn-primary" disabled={!!busy} onClick={() => run("pull")}>
              {busy === "pull" ? <Loader2 size={14} className="spin" /> : <CloudDownload size={14} />}
              拉取（下载合并）
            </button>
          </div>

          {result && (
            <div className={`sync-result ${result.ok ? "ok" : "err"}`}>
              {result.ok ? "✅" : "❌"} {result.message}
            </div>
          )}
          <div className="sync-note">
            同步策略：打包全部 Markdown 笔记为 zip 快照；拉取时按修改时间合并，远端较新的文件会覆盖本地
            （本地旧版自动备份到 .trash），本地较新的文件保留。WebDAV 密码与加密密码仅保存在本地
            <code>.appdata/sync.json</code>。
          </div>
        </div>
    </div>
  );
  return embedded ? modal : (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {modal}
    </div>
  );
}
