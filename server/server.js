/**
 * Fusion Note 协作服务端
 * - REST：登录 / 文档读写
 * - WebSocket：实时同步（整文档全量同步 + 光标广播 + 在线状态）
 * 认证：用户密码登录，签发 token（内存 + 文件持久化）
 */
"use strict";

const http = require("http");
const { WebSocketServer } = require("ws");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 8765;
const DATA_DIR = path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const DOCS_DIR = path.join(DATA_DIR, "docs");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(DOCS_DIR, { recursive: true });

/* ---------- 工具 ---------- */
const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return fallback;
  }
};
const writeJson = (f, data) => {
  fs.writeFileSync(f, JSON.stringify(data, null, 2));
};

// 密码哈希：加盐（新格式 `salt$hash`），兼容旧版无盐哈希
const hashPassword = (pw, salt) => crypto.createHash("sha256").update(salt + pw).digest("hex");
function newUserHash(pw) {
  const salt = crypto.randomBytes(8).toString("hex");
  return `${salt}$${hashPassword(pw, salt)}`;
}
function verifyPassword(u, pw) {
  const h = u.passwordHash || "";
  if (h.includes("$")) {
    const [salt, hv] = h.split("$");
    return hashPassword(pw, salt) === hv;
  }
  return crypto.createHash("sha256").update(pw).digest("hex") === h; // 旧格式（无盐）
}

// 默认用户 admin / admin123（首次启动创建）
function ensureDefaultUser() {
  let users = readJson(USERS_FILE, {});
  if (!users.admin) {
    users.admin = { passwordHash: newUserHash("admin123"), role: "admin", createdAt: new Date().toISOString() };
    writeJson(USERS_FILE, users);
  } else if (!users.admin.role) {
    // 老数据迁移：默认用户补 admin 角色
    users.admin.role = "admin";
    writeJson(USERS_FILE, users);
  }
  return users;
}
const users = ensureDefaultUser();

function roleOf(username) {
  const u = users[username];
  return (u && u.role) || "user";
}
const isAdmin = (username) => roleOf(username) === "admin";
const canEdit = (username) => roleOf(username) !== "viewer";

// token 存储：内存 Map token -> { username, expires }（重启失效，重新登录即可）
const tokens = new Map();
const TOKEN_TTL = 24 * 3600 * 1000; // 24 小时
function issueToken(username) {
  const token = crypto.randomBytes(24).toString("hex");
  tokens.set(token, { username, expires: Date.now() + TOKEN_TTL });
  return token;
}
function getAuthUser(token) {
  const t = tokens.get(token);
  if (!t) return null;
  if (t.expires < Date.now()) {
    tokens.delete(token);
    return null;
  }
  return t.username;
}

/* ---------- 文档存储 ---------- */
// 文档路径白名单：仅允许常见文件名字符（防穿越 + 防任意字符当文件名）
const DOC_PATH_RE = /^[a-zA-Z0-9_\-\u4e00-\u9fa5./ ]{1,200}$/;
const validDocPath = (p) => DOC_PATH_RE.test(p) && !p.includes("..");
const MAX_CONTENT = 2_000_000; // 单文档 2MB 上限
const MAX_COMMENT = 1000;

function docFile(p) {
  // 防止路径穿越
  const safe = p.replace(/\.\./g, "_").replace(/[/\\]+/g, "/").replace(/^\/+/, "");
  return path.join(DOCS_DIR, safe + ".json");
}

function readDoc(p) {
  const f = docFile(p);
  return readJson(f, null);
}

function writeDoc(p, content, username) {
  const f = docFile(p);
  // 版本号以磁盘文件为准（服务器重启后不重置）
  const prev = readDoc(p);
  const ver = (prev?.version || 0) + 1;
  const doc = {
    path: p,
    content,
    version: ver,
    updatedBy: username,
    updatedAt: new Date().toISOString(),
    comments: prev?.comments ?? [],
  };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  writeJson(f, doc);
  return doc;
}

function addComment(p, username, text) {
  const f = docFile(p);
  const doc = readDoc(p) || { path: p, content: "", version: 0, comments: [] };
  const comment = { id: crypto.randomBytes(8).toString("hex"), user: username, text, at: new Date().toISOString() };
  doc.comments = [...(doc.comments ?? []), comment];
  doc.version = (doc.version || 0) + 1;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  writeJson(f, doc);
  return comment;
}

/* ---------- HTTP ---------- */
function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const parts = url.pathname.split("/").filter(Boolean);

  // CORS 预检
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS", "Access-Control-Allow-Headers": "Content-Type,Authorization" });
    res.end();
    return;
  }

  try {
    // POST /api/login
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "login") {
      const { username, password } = await readBody(req);
      const u = users[username];
      if (!u || !verifyPassword(u, String(password || ""))) {
        return sendJson(res, 401, { ok: false, message: "用户名或密码错误" });
      }
      const token = issueToken(username);
      return sendJson(res, 200, { ok: true, token, username, role: roleOf(username) });
    }

    // 以下接口需要 token
    const token = (url.searchParams.get("token") || req.headers.authorization?.replace("Bearer ", "") || "").trim();
    const curUser = getAuthUser(token);
    if (!curUser) {
      return sendJson(res, 401, { ok: false, message: "未登录或 token 失效" });
    }

    // GET /api/users （admin：用户列表）
    if (req.method === "GET" && parts[0] === "api" && parts[1] === "users" && parts.length === 2) {
      if (!isAdmin(curUser)) return sendJson(res, 403, { ok: false, message: "需要管理员权限" });
      const list = Object.entries(users).map(([name, u]) => ({
        username: name,
        role: u.role || "user",
        createdAt: u.createdAt,
      }));
      return sendJson(res, 200, { ok: true, users: list });
    }

    // POST /api/users （admin：添加用户）
    if (req.method === "POST" && parts[0] === "api" && parts[1] === "users") {
      if (!isAdmin(curUser)) return sendJson(res, 403, { ok: false, message: "需要管理员权限" });
      const { username, password, role } = await readBody(req);
      const name = String(username || "").trim();
      if (!/^[a-zA-Z0-9_\-\u4e00-\u9fa5]{1,32}$/.test(name)) {
        return sendJson(res, 400, { ok: false, message: "用户名不合法" });
      }
      if (users[name]) return sendJson(res, 400, { ok: false, message: "用户已存在" });
      if (!password || String(password).length < 4) {
        return sendJson(res, 400, { ok: false, message: "密码至少 4 位" });
      }
      const r = ["admin", "user", "viewer"].includes(role) ? role : "user";
      users[name] = { passwordHash: newUserHash(String(password)), role: r, createdAt: new Date().toISOString() };
      writeJson(USERS_FILE, users);
      return sendJson(res, 200, { ok: true, user: { username: name, role: r } });
    }

    // PUT /api/users/:username （admin：修改角色或重置密码）
    if (req.method === "PUT" && parts[0] === "api" && parts[1] === "users" && parts.length === 3) {
      if (!isAdmin(curUser)) return sendJson(res, 403, { ok: false, message: "需要管理员权限" });
      const name = decodeURIComponent(parts[2]);
      const u = users[name];
      if (!u) return sendJson(res, 404, { ok: false, message: "用户不存在" });
      const body = await readBody(req);
      if (body.role) {
        if (!["admin", "user", "viewer"].includes(body.role)) {
          return sendJson(res, 400, { ok: false, message: "角色不合法" });
        }
        if (name === "admin" && body.role !== "admin") {
          return sendJson(res, 400, { ok: false, message: "不能降低 admin 角色" });
        }
        u.role = body.role;
      }
      if (body.password) {
        if (String(body.password).length < 4) return sendJson(res, 400, { ok: false, message: "密码至少 4 位" });
        u.passwordHash = newUserHash(String(body.password));
      }
      writeJson(USERS_FILE, users);
      return sendJson(res, 200, { ok: true, user: { username: name, role: u.role } });
    }

    // DELETE /api/users/:username （admin：删除用户）
    if (req.method === "DELETE" && parts[0] === "api" && parts[1] === "users" && parts.length === 3) {
      if (!isAdmin(curUser)) return sendJson(res, 403, { ok: false, message: "需要管理员权限" });
      const name = decodeURIComponent(parts[2]);
      if (name === "admin") return sendJson(res, 400, { ok: false, message: "不能删除 admin" });
      if (!users[name]) return sendJson(res, 404, { ok: false, message: "用户不存在" });
      delete users[name];
      writeJson(USERS_FILE, users);
      return sendJson(res, 200, { ok: true });
    }

    // GET /api/docs
    if (req.method === "GET" && parts[0] === "api" && parts[1] === "docs" && parts.length === 2) {
      const list = fs.readdirSync(DOCS_DIR).filter((f) => f.endsWith(".json")).map((f) => {
        const d = readJson(path.join(DOCS_DIR, f), {});
        return { path: d.path, version: d.version || 0, updatedAt: d.updatedAt || "" };
      });
      return sendJson(res, 200, { ok: true, docs: list });
    }

    // GET /api/docs/:docPath
    if (req.method === "GET" && parts[0] === "api" && parts[1] === "docs" && parts.length >= 3) {
      const p = decodeURIComponent(parts.slice(2).join("/"));
      const doc = readDoc(p);
      if (!doc) return sendJson(res, 404, { ok: false, message: "文档不存在" });
      return sendJson(res, 200, { ok: true, doc });
    }

    // PUT /api/docs/:docPath （全量保存）
    if (req.method === "PUT" && parts[0] === "api" && parts[1] === "docs" && parts.length >= 3) {
      if (!canEdit(curUser)) return sendJson(res, 403, { ok: false, message: "只读用户（viewer）不能编辑" });
      const p = decodeURIComponent(parts.slice(2).join("/"));
      if (!validDocPath(p)) return sendJson(res, 400, { ok: false, message: "文档路径不合法" });
      const { content } = await readBody(req);
      const doc = writeDoc(p, String(content ?? "").slice(0, MAX_CONTENT), curUser);
      broadcast({ type: "remote-update", doc: { path: p, content: doc.content, version: doc.version } });
      return sendJson(res, 200, { ok: true, doc });
    }

    sendJson(res, 404, { ok: false, message: "接口不存在" });
  } catch (e) {
    sendJson(res, 500, { ok: false, message: String(e.message || e) });
  }
});

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({ server, path: "/ws" });

const clients = new Map(); // ws -> { username, doc, token }
const docMembers = new Map(); // docPath -> Set<ws>

function broadcast(msg, exceptWs) {
  const raw = JSON.stringify(msg);
  wss.clients.forEach((ws) => {
    if (ws !== exceptWs && ws.readyState === ws.OPEN) ws.send(raw);
  });
}

function broadcastToDoc(doc, msg, exceptWs) {
  const members = docMembers.get(doc);
  if (!members) return;
  const raw = JSON.stringify(msg);
  members.forEach((ws) => {
    if (ws !== exceptWs && ws.readyState === ws.OPEN) ws.send(raw);
  });
}

function sendPresence(doc) {
  const members = docMembers.get(doc);
  const names = members ? [...members].map((ws) => clients.get(ws)?.username).filter(Boolean) : [];
  const uniq = [...new Set(names)];
  const roles = {};
  uniq.forEach((n) => (roles[n] = roleOf(n)));
  broadcastToDoc(doc, { type: "presence", doc, users: uniq, roles });
}

wss.on("connection", (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const token = url.searchParams.get("token") || "";
  const username = getAuthUser(token);
  if (!username) {
    ws.close(4001, "未认证");
    return;
  }
  clients.set(ws, { username, token });
  ws.send(JSON.stringify({ type: "connected", username, role: roleOf(username) }));

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const info = clients.get(ws);
    if (!info) return;

    switch (msg.type) {
      case "join": {
        const doc = String(msg.doc || "");
        if (!doc || !validDocPath(doc)) return;
        info.doc = doc;
        if (!docMembers.has(doc)) docMembers.set(doc, new Set());
        docMembers.get(doc).add(ws);
        // 推送当前文档
        const cur = readDoc(doc);
        ws.send(JSON.stringify({ type: "doc-init", doc: cur }));
        sendPresence(doc);
        break;
      }
      case "update": {
        const doc = String(msg.doc || "");
        if (info.doc !== doc || !validDocPath(doc)) break;
        if (!canEdit(info.username)) {
          ws.send(JSON.stringify({ type: "error", message: "只读用户（viewer）不能编辑" }));
          break;
        }
        const saved = writeDoc(doc, String(msg.content ?? "").slice(0, MAX_CONTENT), info.username);
        broadcastToDoc(doc, { type: "remote-update", doc: { path: doc, content: saved.content, version: saved.version }, from: info.username }, ws);
        break;
      }
      case "cursor": {
        const doc = String(msg.doc || "");
        if (info.doc !== doc) break;
        broadcastToDoc(doc, {
          type: "cursor",
          doc,
          username: info.username,
          from: msg.from,
          to: msg.to,
        }, ws);
        break;
      }
      case "comment": {
        const doc = String(msg.doc || "");
        if (info.doc !== doc || !validDocPath(doc)) break;
        if (!canEdit(info.username)) {
          ws.send(JSON.stringify({ type: "error", message: "只读用户（viewer）不能评论" }));
          break;
        }
        const comment = addComment(doc, info.username, String(msg.text || "").slice(0, MAX_COMMENT));
        broadcastToDoc(doc, { type: "comment", doc, comment }, ws);
        break;
      }
      case "ping": {
        ws.send(JSON.stringify({ type: "pong" }));
        break;
      }
    }
  });

  ws.on("close", () => {
    const info = clients.get(ws);
    if (info?.doc) {
      docMembers.get(info.doc)?.delete(ws);
      sendPresence(info.doc);
    }
    clients.delete(ws);
  });
});

server.listen(PORT, () => {
  console.log(`Fusion Note 协作服务端运行中: http://localhost:${PORT}`);
  console.log(`默认账号: admin / admin123`);
  console.log(`数据目录: ${DATA_DIR}`);
});
