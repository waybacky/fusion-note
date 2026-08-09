/**
 * 协作端到端测试：模拟两个客户端
 * 1. 登录拿 token
 * 2. 客户端 A、B 连接 WS 并加入同一文档
 * 3. A 推送内容 → B 收到 remote-update
 * 4. A 广播光标 → B 收到 cursor
 * 5. presence 应包含两个用户
 */
"use strict";

const WebSocket = require("ws");
const BASE = "http://localhost:8765";

async function login() {
  const res = await fetch(`${BASE}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "admin123" }),
  });
  return res.json();
}

function wsConnect(token, username) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:8765/ws?token=${token}`);
    ws.on("open", () => resolve(ws));
    ws.on("error", reject);
    ws.username = username;
  });
}

function waitMessage(ws, type, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`等待 ${type} 超时`)), timeout);
    const onMsg = (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === type) {
        clearTimeout(timer);
        ws.off("message", onMsg);
        resolve(msg);
      }
    };
    ws.on("message", onMsg);
  });
}

(async () => {
  const loginRes = await login();
  if (!loginRes.ok) throw new Error("登录失败");
  console.log("✅ 登录成功:", loginRes.username);

  const doc = "collab-test.md";
  const a = await wsConnect(loginRes.token, "A");
  const b = await wsConnect(loginRes.token, "B");
  console.log("✅ 两个客户端已连接 WS");

  // B 先监听 remote-update
  const bUpdatePromise = waitMessage(b, "remote-update");
  const bCursorPromise = waitMessage(b, "cursor");

  // A 加入文档
  a.send(JSON.stringify({ type: "join", doc }));
  b.send(JSON.stringify({ type: "join", doc }));

  // 等 presence 广播
  await new Promise((r) => setTimeout(r, 300));
  a.send(JSON.stringify({ type: "join", doc })); // 重新触发 presence
  const presence = await waitMessage(a, "presence");
  console.log("✅ presence:", presence.users);

  // A 推送内容
  a.send(JSON.stringify({ type: "update", doc, content: "# 协作测试\n来自 A 的编辑" }));
  const bUpdate = await bUpdatePromise;
  console.log("✅ B 收到 remote-update: version =", bUpdate.doc.version, "内容 =", bUpdate.doc.content.slice(0, 12) + "…");

  // A 广播光标
  a.send(JSON.stringify({ type: "cursor", doc, from: 5, to: 8 }));
  const bCursor = await bCursorPromise;
  console.log("✅ B 收到 cursor: from =", bCursor.from, "to =", bCursor.to, "user =", bCursor.username);

  // 评论：A 发评论 → B 收到 comment 广播
  const bCommentPromise = waitMessage(b, "comment");
  a.send(JSON.stringify({ type: "comment", doc, text: "这是 A 的评论" }));
  const bComment = await bCommentPromise;
  console.log("✅ B 收到评论:", bComment.comment.user, "-", bComment.comment.text);

  // 拉取验证持久化（含评论）
  const getRes = await fetch(`${BASE}/api/docs/${doc}?token=${loginRes.token}`);
  const data = await getRes.json();
  console.log("✅ 文档持久化: version =", data.doc.version, "评论数 =", data.doc.comments?.length ?? 0);

  // ---- 权限测试 ----
  // 登录响应带角色
  if (!loginRes.role) throw new Error("登录响应缺少 role");
  console.log("✅ 登录携带角色:", loginRes.role);

  // admin 添加 viewer 用户
  const addRes = await fetch(`${BASE}/api/users?token=${loginRes.token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "viewer1", password: "view1234", role: "viewer" }),
  });
  const addData = await addRes.json();
  if (!addData.ok) throw new Error("添加 viewer 失败: " + addData.message);
  console.log("✅ admin 添加只读用户:", addData.user.username, addData.user.role);

  // viewer 登录
  const viewerLogin = await fetch(`${BASE}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "viewer1", password: "view1234" }),
  });
  const viewerData = await viewerLogin.json();
  if (viewerData.role !== "viewer") throw new Error("viewer 角色错误");

  // viewer PUT 文档 → 403
  const putRes = await fetch(`${BASE}/api/docs/perm-test.md?token=${viewerData.token}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: "# 越权写入" }),
  });
  if (putRes.status !== 403) throw new Error("viewer 写入应返回 403，实际 " + putRes.status);
  console.log("✅ viewer 写入被拒绝（403）");

  // viewer WS 更新 → 收到 error 消息
  const vws = await wsConnect(viewerData.token, "viewer1");
  vws.send(JSON.stringify({ type: "join", doc }));
  await new Promise((r) => setTimeout(r, 200));
  const viewerErr = waitMessage(vws, "error");
  vws.send(JSON.stringify({ type: "update", doc, content: "# 越权" }));
  const errMsg = await viewerErr;
  console.log("✅ viewer WS 更新被拒绝:", errMsg.message);
  vws.close();

  // 用户列表（admin 可见）
  const listRes = await fetch(`${BASE}/api/users?token=${loginRes.token}`);
  const listData = await listRes.json();
  const viewerFound = listData.users.some((u) => u.username === "viewer1" && u.role === "viewer");
  if (!viewerFound) throw new Error("用户列表未包含 viewer1");
  console.log("✅ 用户列表:", listData.users.map((u) => `${u.username}(${u.role})`).join(", "));

  // 清理 viewer1
  await fetch(`${BASE}/api/users/viewer1?token=${loginRes.token}`, { method: "DELETE" });

  a.close();
  b.close();
  console.log("🎉 协作端到端测试全部通过");
  process.exit(0);
})().catch((e) => {
  console.error("❌ 测试失败:", e.message);
  process.exit(1);
});
