import { useEffect, useState } from "react";
import { Link2, PanelRightClose, ListTree, Users, UserPlus, MessageSquare, Send, Sparkles, History } from "lucide-react";
import { useVaultStore } from "../store/vault";
import { api } from "../api";
import { CollabClient, CommentItem } from "../collab/client";
import VersionHistory from "./VersionHistory";

interface OutlineItem {
  level: number;
  text: string;
}

interface Props {
  outline: OutlineItem[];
  reloadKey: number;
  collabOnline?: string[];
  collabConnected?: boolean;
  onOpenCollab?: () => void;
  onClose?: () => void;
}

/** 版本历史 Tab */
export default function BacklinksPanel({ outline, reloadKey, collabOnline = [], collabConnected = false, onOpenCollab, onClose }: Props) {
  const vault = useVaultStore();
  const [tab, setTab] = useState<"links" | "outline" | "history" | "collab" | "comments" | "related">("links");
  const [comments, setComments] = useState<CommentItem[]>(CollabClient.get().comments);
  const [commentText, setCommentText] = useState("");

  // 评论实时刷新
  useEffect(() => {
    const client = CollabClient.get();
    const off = client.on((e) => {
      if (e.type === "comment" || e.type === "doc-init") {
        setComments([...client.comments]);
      }
    });
    return off;
  }, []);

  const sendComment = () => {
    const t = commentText.trim();
    if (!t) return;
    CollabClient.get().pushComment(t);
    setCommentText("");
  };

  const fmtTime = (iso: string) => {
    try {
      const d = new Date(iso);
      return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    } catch {
      return "";
    }
  };

  if (!vault.currentPath && tab === "links") {
    return null;
  }

  const scrollToHeading = (text: string) => {
    window.dispatchEvent(new CustomEvent("fn-scroll-to-heading", { detail: text }));
  };

  return (
    <aside className="backlinks-panel doc-expanded-panel">
      <div className="panel-header">
        <span>
          <Link2 size={13} /> 面板
        </span>
        <button className="icon-btn" title="收起面板" onClick={onClose}>
          <PanelRightClose size={14} />
        </button>
      </div>
      <div className="panel-tabs">
        <button className={tab === "links" ? "active" : ""} onClick={() => setTab("links")}>
          <Link2 size={12} /> 链接
          {vault.backlinks.length + vault.inlinks.length > 0 && (
            <span className="panel-count">{vault.backlinks.length + vault.inlinks.length}</span>
          )}
        </button>
        <button className={tab === "outline" ? "active" : ""} onClick={() => setTab("outline")}>
          <ListTree size={12} /> 大纲
          {outline.length > 0 && <span className="panel-count">{outline.length}</span>}
        </button>
        <button className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}
          disabled={!vault.currentPath || !vault.currentPath.endsWith(".md")} title="版本历史">
          <History size={12} /> 历史
        </button>
        <button
          className={tab === "collab" ? "active" : ""}
          onClick={() => setTab("collab")}
          title="在线用户"
        >
          <Users size={12} /> 在线
          {collabOnline.length > 0 && <span className="panel-count">{collabOnline.length}</span>}
        </button>
        <button
          className={tab === "comments" ? "active" : ""}
          onClick={() => setTab("comments")}
          title="协作评论"
        >
          <MessageSquare size={12} /> 评论
          {comments.length > 0 && <span className="panel-count">{comments.length}</span>}
        </button>
        <button
          className={tab === "related" ? "active" : ""}
          onClick={() => setTab("related")}
          disabled={!vault.currentPath}
          title="相关页面推荐"
        >
          <Sparkles size={12} /> 相关
        </button>
      </div>
      <div className="panel-body">
        {tab === "history" && <VersionHistory path={vault.currentPath} reloadKey={reloadKey} />}
        {tab === "links" && vault.currentPath && (
          <>
            <div className="doc-links-group">
              <div className="doc-links-group-title">被链接（其他文档 → 本文）</div>
              {vault.inlinks.length === 0 && <div className="doc-links-empty">暂无其他文档链接到本文</div>}
              {vault.inlinks.map((b, i) => (
                <div
                  key={i}
                  className="doc-links-item"
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent("fn-open-note-path", { detail: b.from_path }));
                  }}
                  title={`打开「${b.from_title}」`}
                >
                  {b.from_title}
                </div>
              ))}
            </div>
            <div className="doc-links-group">
              <div className="doc-links-group-title">已连接（本文 → 其他文档）</div>
              {vault.backlinks.length === 0 && <div className="doc-links-empty">本文没有链接到其他文档</div>}
              {vault.backlinks.map((b, i) => {
                const targetExists = b.from_path.toLowerCase().endsWith(".md");
                return (
                  <div key={i} className="doc-links-item">
                    <span
                      className="doc-links-item-name"
                      onClick={() => {
                        if (targetExists) {
                          window.dispatchEvent(new CustomEvent("fn-open-note-path", { detail: b.from_path }));
                        }
                      }}
                      title={targetExists ? `打开「${b.from_title}」` : `创建「${b.from_title}」`}
                    >
                      {b.from_title}
                    </span>
                    {!targetExists && (
                      <button
                        className="doc-links-create"
                        onClick={() =>
                          window.dispatchEvent(new CustomEvent("fn-create-note-title", { detail: b.from_title }))
                        }
                      >
                        创建
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {tab === "outline" && (
          <>
            {!vault.currentPath && <div className="panel-empty">打开一篇笔记查看大纲</div>}
            {vault.currentPath && outline.length === 0 && (
              <div className="panel-empty">本篇没有标题</div>
            )}
            {outline.map((h, i) => (
              <div
                key={i}
                className="outline-item"
                style={{ paddingLeft: 8 + (h.level - 1) * 14 }}
                onClick={() => scrollToHeading(h.text)}
                title={h.text}
              >
                <span className={`outline-dot lv-${Math.min(h.level, 6)}`} />
                <span className="outline-text">{h.text}</span>
              </div>
            ))}
          </>
        )}
        {tab === "collab" && (
          <div className="collab-panel">
            {!collabConnected && (
              <>
                <div className="panel-empty">未连接协作服务器</div>
                <button className="collab-join" onClick={onOpenCollab}>
                  <UserPlus size={13} /> 连接协作服务器
                </button>
              </>
            )}
            {collabConnected && (
              <>
                <div className="collab-self">
                  当前身份：<strong>{CollabClient.get().username}</strong>
                  <span className={`role-badge role-${CollabClient.get().role}`}>
                    {roleLabel(CollabClient.get().role)}
                  </span>
                  {!CollabClient.get().canEdit && (
                    <div className="role-readonly-hint">只读模式：可查看与评论，不能编辑</div>
                  )}
                </div>
                <div className="collab-users-title">在线用户（{collabOnline.length}）</div>
                {collabOnline.length === 0 && <div className="panel-empty">暂无其他在线用户</div>}
                {collabOnline.map((u, i) => {
                  const hue = [...u].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 360;
                  const role = (CollabClient.get().onlineRoles[u] as string) || "user";
                  return (
                    <div key={i} className="collab-user">
                      <span
                        className="collab-user-dot"
                        style={{ background: `hsl(${hue} 80% 55%)` }}
                      />
                      <span className="collab-user-name">{u}</span>
                      {u === CollabClient.get().username && <span className="collab-you">（我）</span>}
                      <span className={`role-badge role-${role}`}>{roleLabel(role)}</span>
                    </div>
                  );
                })}
                <button className="collab-join" onClick={onOpenCollab}>
                  <Users size={13} /> 协作设置
                </button>
              </>
            )}
          </div>
        )}
        {tab === "related" && <RelatedTab key={reloadKey} />}
        {tab === "comments" && (
          <div className="comments-panel">
            {!collabConnected ? (
              <div className="panel-empty">
                <p>评论需要先连接协作服务器</p>
                <button className="collab-join" onClick={onOpenCollab}>
                  <UserPlus size={13} /> 连接协作服务器
                </button>
              </div>
            ) : comments.length === 0 ? (
              <div className="panel-empty">暂无评论 —— 与协作者在此交流</div>
            ) : (
              comments.map((c) => {
                const hue = [...c.user].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 360;
                return (
                  <div key={c.id} className="comment-item">
                    <span className="comment-avatar" style={{ background: `hsl(${hue} 70% 50%)` }}>
                      {c.user.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="comment-body">
                      <div className="comment-meta">
                        <span className="comment-user">{c.user}</span>
                        <span className="comment-time">{fmtTime(c.at)}</span>
                      </div>
                      <div className="comment-text">{c.text}</div>
                    </div>
                  </div>
                );
              })
            )}
            {collabConnected && (
              <div className="comment-input-row">
                <input
                  className="comment-input"
                  placeholder="写评论…"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && sendComment()}
                />
                <button className="comment-send" onClick={sendComment} title="发送">
                  <Send size={13} />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

interface RelatedItem {
  title: string;
  path: string;
  score: number;
  sharedTags: string[];
  directLinks: number;
  coNeighbors: number;
}

function roleLabel(role: string): string {
  return role === "admin" ? "管理员" : role === "viewer" ? "只读" : "编辑";
}

/** 相关页面推荐：基于标签共现 + 直接链接 + 共同邻居评分 */
function RelatedTab() {
  const vault = useVaultStore();
  const [items, setItems] = useState<RelatedItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .graphData()
      .then((g) => {
        if (!alive || !vault.currentPath) return;
        const cur = g.nodes.find((n) => n.path === vault.currentPath);
        if (!cur) {
          setItems([]);
          setLoading(false);
          return;
        }
        const curTags = new Set(cur.tags || []);
        const adjacent = new Map<string, Set<string>>();
        g.edges.forEach((e) => {
          if (!adjacent.has(e.from)) adjacent.set(e.from, new Set());
          if (!adjacent.has(e.to)) adjacent.set(e.to, new Set());
          adjacent.get(e.from)!.add(e.to);
          adjacent.get(e.to)!.add(e.from);
        });
        const neighborSet = adjacent.get(cur.path) ?? new Set<string>();
        const scored: RelatedItem[] = [];
        for (const n of g.nodes) {
          if (n.path === cur.path) continue;
          const shared = (n.tags || []).filter((t) => curTags.has(t));
          const direct = g.edges.filter(e => (e.from === cur.path && e.to === n.path) || (e.to === cur.path && e.from === n.path)).length;
          const co = [...(adjacent.get(n.path) ?? [])].filter(path => neighborSet.has(path)).length;
          const score = shared.length * 2 + direct * 3 + co;
          if (score > 0) {
            scored.push({
              title: n.title,
              path: n.path || "",
              score,
              sharedTags: shared,
              directLinks: direct,
              coNeighbors: co,
            });
          }
        }
        scored.sort((a, b) => b.score - a.score);
        setItems(scored.slice(0, 12));
        setLoading(false);
      })
      .catch(() => {
        if (alive) {
          setItems([]);
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [vault.currentPath]);

  const openRelated = (path: string) => {
    window.dispatchEvent(new CustomEvent("fn-open-note-path", { detail: path }));
  };

  return (
    <div className="related-panel">
      {loading && <div className="panel-empty">计算中…</div>}
      {!loading && items.length === 0 && (
        <div className="panel-empty">暂无推荐 —— 添加标签或链接后会出现相关页面</div>
      )}
      {items.map((it) => (
        <div key={it.path || it.title} className="related-item" onClick={() => openRelated(it.path)}>
          <div className="related-title">{it.title}</div>
          <div className="related-reason">
            {it.sharedTags.length > 0 && <span>共享标签 {it.sharedTags.slice(0, 3).join("、")}</span>}
            {it.directLinks > 0 && <span>{it.directLinks} 条直接链接</span>}
            {it.coNeighbors > 0 && <span>{it.coNeighbors} 个共同邻居</span>}
          </div>
        </div>
      ))}
    </div>
  );
}
