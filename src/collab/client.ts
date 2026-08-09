/** 协作客户端：REST 认证 + WebSocket 实时同步 */

export interface CollabConfig {
  url: string;
  username: string;
  password: string;
  token: string;
}

export interface RemoteUser {
  username: string;
}

export interface CursorInfo {
  username: string;
  from: number;
  to: number;
}

export interface CommentItem {
  id: string;
  user: string;
  text: string;
  at: string;
}

const CONFIG_KEY = "fn-collab-config";

/** 协作通知：桌面通知（授权后）+ 应用内 toast */
function collabNotify(title: string, body: string) {
  try {
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification(title, { body });
    }
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent("fn-toast", { detail: `${title}：${body}` }));
}

export function getCollabConfig(): CollabConfig {
  try {
    return JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}") as CollabConfig;
  } catch {
    return { url: "", username: "", password: "", token: "" };
  }
}

export function saveCollabConfig(cfg: CollabConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
}

export async function collabLogin(cfg: CollabConfig): Promise<{ ok: boolean; message: string }> {
  try {
    const base = cfg.url.trim().replace(/\/$/, "");
    if (!base) return { ok: false, message: "请填写服务器地址" };
    const res = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: cfg.username, password: cfg.password }),
    });
    const data = await res.json();
    if (data.ok) {
      saveCollabConfig({ ...cfg, token: data.token });
      return { ok: true, message: `已连接为 ${data.username}` };
    }
    return { ok: false, message: data.message || "登录失败" };
  } catch (e) {
    return { ok: false, message: `连接失败: ${String(e)}` };
  }
}

export async function collabLogout() {
  saveCollabConfig({ ...getCollabConfig(), token: "" });
  CollabClient.instance?.disconnect();
}

type Listener = (event: { type: string; data?: any }) => void;

/** 协作客户端单例 */
export class CollabClient {
  static instance: CollabClient | null = null;
  static get() {
    if (!CollabClient.instance) CollabClient.instance = new CollabClient();
    return CollabClient.instance;
  }

  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  connected = false;
  username = "";
  role = "user";
  currentDoc: string | null = null;
  onlineUsers: string[] = [];
  /** username -> role 映射（来自 presence） */
  onlineRoles: Record<string, string> = {};
  serverVersion = 0;
  comments: CommentItem[] = [];

  /** 连接 WebSocket 并加入文档 */
  connect(docPath: string): boolean {
    const cfg = getCollabConfig();
    if (!cfg.token) return false;
    this.disconnect();
    const base = cfg.url.trim().replace(/\/$/, "");
    if (!base) return false;
    const wsUrl = `${base.replace(/^http/, "ws")}/ws?token=${encodeURIComponent(cfg.token)}`;
    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      ws.onopen = () => {
        this.connected = true;
        this.username = cfg.username;
        this.joinDoc(docPath);
        this.emit({ type: "status", data: { connected: true } });
      };
      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data as string);
        } catch {
          return;
        }
        this.handleMessage(msg);
      };
      ws.onclose = () => {
        this.connected = false;
        this.onlineUsers = [];
        this.emit({ type: "status", data: { connected: false } });
      };
      ws.onerror = () => {
        this.connected = false;
        this.emit({ type: "status", data: { connected: false, error: true } });
      };
      return true;
    } catch {
      return false;
    }
  }

  disconnect() {
    this.ws?.close();
    this.ws = null;
    this.connected = false;
    this.currentDoc = null;
    this.onlineUsers = [];
    this.serverVersion = 0;
  }

  private send(obj: object) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  private joinDoc(doc: string) {
    this.currentDoc = doc;
    this.send({ type: "join", doc });
  }

  private handleMessage(msg: any) {
    switch (msg.type) {
      case "connected":
        this.username = msg.username;
        this.role = msg.role || "user";
        break;
      case "doc-init":
        this.serverVersion = msg.doc?.version ?? 0;
        this.comments = msg.doc?.comments ?? [];
        this.emit({ type: "doc-init", data: msg.doc });
        break;
      case "remote-update":
        this.serverVersion = msg.doc?.version ?? this.serverVersion;
        this.emit({ type: "remote-update", data: msg.doc });
        break;
      case "comment": {
        this.comments = [...this.comments, msg.comment];
        this.emit({ type: "comment", data: msg.comment });
        // 通知：他人评论
        const c = msg.comment;
        if (c && c.user !== this.username) {
          collabNotify(`${c.user} 评论了「${this.currentDoc ?? ""}」`, c.text);
        }
        break;
      }
      case "presence": {
        const prev = new Set(this.onlineUsers);
        this.onlineUsers = msg.users ?? [];
        this.onlineRoles = msg.roles ?? {};
        this.emit({ type: "presence", data: this.onlineUsers });
        // 通知：新成员加入
        const newcomers = this.onlineUsers.filter((u) => u !== this.username && !prev.has(u));
        if (newcomers.length > 0) {
          collabNotify("协作者上线", `${newcomers.join("、")} 加入了当前文档`);
        }
        break;
      }
      case "cursor":
        this.emit({
          type: "cursor",
          data: { username: msg.username, from: msg.from, to: msg.to } as CursorInfo,
        });
        break;
      case "error":
        this.emit({ type: "error", data: msg.message });
        window.dispatchEvent(new CustomEvent("fn-toast", { detail: String(msg.message || "协作错误") }));
        break;
      default:
        break;
    }
  }

  /** 推送文档内容 */
  pushContent(doc: string, content: string) {
    this.send({ type: "update", doc, content });
  }

  /** 广播光标 */
  pushCursor(from: number, to: number) {
    if (!this.currentDoc) return;
    this.send({ type: "cursor", doc: this.currentDoc, from, to });
  }

  /** 当前用户是否可编辑（viewer 只读） */
  get canEdit(): boolean {
    return this.role !== "viewer";
  }

  /** 添加评论 */
  pushComment(text: string) {
    if (!this.currentDoc || !this.connected) return;
    if (!this.canEdit) {
      window.dispatchEvent(new CustomEvent("fn-toast", { detail: "只读用户（viewer）不能评论" }));
      return;
    }
    this.send({ type: "comment", doc: this.currentDoc, text });
  }

  on(listener: Listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: { type: string; data?: any }) {
    this.listeners.forEach((l) => l(event));
  }
}
