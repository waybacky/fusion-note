import { useEffect, useState } from "react";
import { X, Users, Loader2, Plug, Unplug, Server, Play, Square, Copy, Check } from "lucide-react";
import { CollabClient, collabLogin, collabLogout, getCollabConfig, CollabConfig } from "../collab/client";
import { api, ServerStatus } from "../api";
import { confirmDialog } from "../utils/confirm";

interface Props {
  onClose: () => void;
  currentPath: string | null;
  /** 内嵌模式：不带遮罩，用于设置面板内页面切换 */
  embedded?: boolean;
}

export default function CollabSettings({ onClose, currentPath, embedded }: Props) {
  const [view, setView] = useState<"connect" | "server">("connect");
  const [cfg, setCfg] = useState<CollabConfig>(getCollabConfig());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const client = CollabClient.get();
  const [connected, setConnected] = useState(client.connected);

  useEffect(() => {
    const off = client.on((e) => {
      if (e.type === "status") {
        setConnected(Boolean((e.data as any)?.connected));
      }
    });
    return off;
  }, [client]);

  const connect = async () => {
    setBusy(true);
    setMsg(null);
    const r = await collabLogin(cfg);
    setMsg({ ok: r.ok, text: r.message });
    if (r.ok && currentPath) {
      client.connect(currentPath);
    }
    setBusy(false);
  };

  const disconnect = () => {
    collabLogout();
    setConnected(false);
    setMsg({ ok: true, text: "已断开" });
  };

  const modal = (
    <div className="modal sync-modal">
        <div className="modal-header">
          <span className="modal-title">
            <Users size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
            协作设置
          </span>
          <button className="icon-btn" onClick={onClose}><X size={15} /></button>
        </div>
        <div className="collab-view-tabs">
          <button className={view === "connect" ? "active" : ""} onClick={() => setView("connect")}>
            <Plug size={13} /> 连接服务器
          </button>
          <button className={view === "server" ? "active" : ""} onClick={() => setView("server")}>
            <Server size={13} /> 本机服务端
          </button>
        </div>
        <div className="modal-body">
        {view === "connect" ? (
          <>
          <p className="sync-hint">
            连接 Fusion Note 协作服务端（<code>server/</code> 目录，<code>node server.js</code> 启动）。
            登录后打开笔记即进入实时协作：多人同时编辑、光标可见。
          </p>
          <label className="row-editor-label">服务器地址</label>
          <input
            className="modal-input"
            placeholder="http://localhost:8765"
            value={cfg.url}
            onChange={(e) => setCfg({ ...cfg, url: e.target.value })}
          />
          <div style={{ display: "flex", gap: 8 }}>
            <div style={{ flex: 1 }}>
              <label className="row-editor-label">用户名</label>
              <input
                className="modal-input"
                placeholder="admin"
                value={cfg.username}
                onChange={(e) => setCfg({ ...cfg, username: e.target.value })}
              />
            </div>
            <div style={{ flex: 1 }}>
              <label className="row-editor-label">密码</label>
              <input
                className="modal-input"
                type="password"
                placeholder="默认 admin123"
                value={cfg.password}
                onChange={(e) => setCfg({ ...cfg, password: e.target.value })}
              />
            </div>
          </div>

          <div className="sync-actions">
            <button className="btn-primary" disabled={busy} onClick={connect}>
              {busy ? <Loader2 size={14} className="spin" /> : <Plug size={14} />}
              {connected ? "重新连接" : "连接"}
            </button>
            <button className="btn-secondary" onClick={disconnect}>
              <Unplug size={14} /> 断开
            </button>
          </div>

          {msg && (
            <div className={`sync-result ${msg.ok ? "ok" : "err"}`}>
              {msg.ok ? "✅" : "❌"} {msg.text}
            </div>
          )}
          {connected && (
            <div className="sync-result ok">
              <Server size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
              已连接 · 在线 {client.onlineUsers.length} 人 · 当前文档：{currentPath ?? "无"}
            </div>
          )}
          <div className="sync-note">
            服务端默认账号 <code>admin / admin123</code>（数据存 <code>server/data/</code>）。
            同步策略：编辑内容全量同步，冲突时后保存方生效（last-write-wins），本地版本历史可随时恢复。
            角色权限：<strong>管理员</strong>可管理用户；<strong>编辑</strong>可读写评论；<strong>只读</strong>仅可查看。
          </div>
          <UserManagerTab client={client} />
          </>
        ) : (
          <ServerTab />
        )}
        </div>
    </div>
  );
  return embedded ? modal : (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {modal}
    </div>
  );
}

/* ---------- 用户管理（仅管理员可见） ---------- */
interface RemoteUser {
  username: string;
  role: string;
  createdAt?: string;
}

function UserManagerTab({ client }: { client: CollabClient }) {
  const [users, setUsers] = useState<RemoteUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newPass, setNewPass] = useState("");
  const [newRole, setNewRole] = useState("user");

  const base = () => {
    const cfg = getCollabConfig();
    return cfg.url.trim().replace(/\/$/, "");
  };

  const load = async () => {
    try {
      const cfg = getCollabConfig();
      const res = await fetch(`${base()}/api/users?token=${encodeURIComponent(cfg.token)}`);
      const data = await res.json();
      if (data.ok) {
        setUsers(data.users);
        setError(null);
      } else {
        setError(data.message || "加载失败");
        setUsers(null);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    if (client.role === "admin") load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client.role, client.connected]);

  if (client.role !== "admin") return null;

  const addUser = async () => {
    setError(null);
    if (!newName.trim() || !newPass) {
      setError("请填写用户名和密码");
      return;
    }
    try {
      const cfg = getCollabConfig();
      const res = await fetch(`${base()}/api/users?token=${encodeURIComponent(cfg.token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: newName.trim(), password: newPass, role: newRole }),
      });
      const data = await res.json();
      if (!data.ok) {
        setError(data.message || "添加失败");
        return;
      }
      setNewName("");
      setNewPass("");
      load();
    } catch (e) {
      setError(String(e));
    }
  };

  const setRole = async (name: string, role: string) => {
    try {
      const cfg = getCollabConfig();
      await fetch(`${base()}/api/users/${encodeURIComponent(name)}?token=${encodeURIComponent(cfg.token)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      load();
    } catch (e) {
      setError(String(e));
    }
  };

  const removeUser = async (name: string) => {
    const ok = await confirmDialog(`确定删除用户「${name}」？`);
    if (!ok) return;
    try {
      const cfg = getCollabConfig();
      await fetch(`${base()}/api/users/${encodeURIComponent(name)}?token=${encodeURIComponent(cfg.token)}`, {
        method: "DELETE",
      });
      load();
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="user-manager">
      <div className="user-manager-title">👥 用户管理（管理员）</div>
      {error && <div className="sync-result err">❌ {error}</div>}
      <div className="user-add-row">
        <input
          className="modal-input"
          placeholder="新用户名"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <input
          className="modal-input"
          type="password"
          placeholder="密码（≥4 位）"
          value={newPass}
          onChange={(e) => setNewPass(e.target.value)}
        />
        <select className="db-group-select" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
          <option value="user">编辑</option>
          <option value="viewer">只读</option>
          <option value="admin">管理员</option>
        </select>
        <button className="btn-primary" onClick={addUser}>添加</button>
      </div>
      {users === null && !error && <div className="template-loading">加载用户…</div>}
      {users?.map((u) => (
        <div key={u.username} className="user-row">
          <span className="user-row-name">{u.username}</span>
          <select
            className="db-group-select"
            value={u.role}
            disabled={u.username === "admin"}
            onChange={(e) => setRole(u.username, e.target.value)}
          >
            <option value="user">编辑</option>
            <option value="viewer">只读</option>
            <option value="admin">管理员</option>
          </select>
          {u.username !== "admin" && (
            <button className="icon-btn" title="删除用户" onClick={() => removeUser(u.username)}>
              <X size={13} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/* ---------- 本机服务端管理 ---------- */
function ServerTab() {
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const refresh = async () => {
    try {
      setErr(null);
      setStatus(await api.serverStatus());
    } catch (e) {
      setErr(String(e));
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      setStatus(await api.serverStart());
    } catch (e) {
      setErr(String(e));
    }
    setBusy(false);
  };

  const stop = async () => {
    setBusy(true);
    setErr(null);
    try {
      setStatus(await api.serverStop());
    } catch (e) {
      setErr(String(e));
    }
    setBusy(false);
  };

  const copyIp = async (ip: string) => {
    try {
      await navigator.clipboard.writeText(`http://${ip}:${status?.port ?? 8765}`);
      setCopied(ip);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="server-tab">
      <div className="server-status-card">
        <div className="server-status-row">
          <span className={`server-dot ${status?.running ? "on" : ""}`} />
          <span className="server-status-text">
            {status?.running ? "服务端正在运行" : "服务端未运行"}
            {status?.running ? `（端口 ${status.port}）` : ""}
          </span>
        </div>
        <div className="server-actions">
          <button
            className="btn-primary"
            disabled={busy || !!status?.running}
            onClick={start}
          >
            {busy ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
            启动服务端
          </button>
          <button
            className="btn-secondary"
            disabled={busy || !status?.running}
            onClick={stop}
          >
            <Square size={13} /> 停止服务端
          </button>
          <button className="icon-btn" onClick={refresh} title="刷新状态">
            <Loader2 size={14} className={busy ? "spin" : ""} />
          </button>
        </div>
        {err && <div className="sync-result err">❌ {err}</div>}
      </div>

      {status?.running && (
        <>
          <p className="server-tip">
            其他电脑连接本机：打开协作设置 → 服务器地址填下方任一地址，用账号登录即可。
          </p>
          <div className="server-ips">
            {status.ips.map((ip) => (
              <div key={ip} className="server-ip-row">
                <code>http://{ip}:{status.port}</code>
                <button
                  className="icon-btn"
                  title="复制地址"
                  onClick={() => copyIp(ip)}
                >
                  {copied === ip ? <Check size={13} /> : <Copy size={13} />}
                </button>
              </div>
            ))}
          </div>
          <div className="sync-note">
            默认账号 <code>admin / admin123</code>；数据保存在服务端电脑的 <code>server/data/</code> 目录。
            本机自己连接时填 <code>http://localhost:8765</code>。
          </div>
        </>
      )}
    </div>
  );
}
