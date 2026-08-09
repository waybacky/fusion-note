import React, { useEffect, useState } from "react";
import {
  Folder, FileText, Search,
  MoreHorizontal, Pencil, Trash2, ChevronRight, ChevronDown, Plus, Puzzle, Settings, X,
  PanelLeftClose, Sun, Moon,
} from "lucide-react";
import { FileNode, SearchHit } from "../api";
import { confirmDialog } from "../utils/confirm";
import { useVaultStore } from "../store/vault";
import { useUiStore } from "../store/ui";
import PluginManager from "./PluginManager";

const FileTreeItem: React.FC<{
  node: FileNode;
  depth: number;
  activePath: string | null;
  onOpen: (path: string) => void;
  onRename: (path: string) => void;
  onDelete: (path: string) => void;
}> = ({ node, depth, activePath, onOpen, onRename, onDelete }) => {
  const [expanded, setExpanded] = useState(depth < 1);
  const [menuOpen, setMenuOpen] = useState(false);

  if (node.kind === "folder") {
    return (
      <div>
        <div
          className={`tree-row ${expanded ? "expanded" : ""}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={() => setExpanded((e) => !e)}
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Folder size={14} className="tree-icon folder" />
          <span className="tree-label">{node.name}</span>
        </div>
        {expanded &&
          node.children.map((c) => (
            <FileTreeItem
              key={c.path}
              node={c}
              depth={depth + 1}
              activePath={activePath}
              onOpen={onOpen}
              onRename={onRename}
              onDelete={onDelete}
            />
          ))}
      </div>
    );
  }

  return (
    <div
      className={`tree-row file ${activePath === node.path ? "active" : ""}`}
      style={{ paddingLeft: 6 + depth * 14 }}
      onClick={() => onOpen(node.path)}
    >
      <FileText size={14} className="tree-icon file" />
      <span className="tree-label">{node.name}</span>
      {menuOpen && (
        <span
          className="tree-menu"
          onMouseLeave={() => setMenuOpen(false)}
          onClick={(e) => e.stopPropagation()}
        >
          <button title="重命名" onClick={() => onRename(node.path)}>
            <Pencil size={12} />
          </button>
          <button title="删除" onClick={() => onDelete(node.path)}>
            <Trash2 size={12} />
          </button>
        </span>
      )}
      <button
        className="tree-more"
        title="操作"
        onClick={(e) => {
          e.stopPropagation();
          setMenuOpen((m) => !m);
        }}
      >
        <MoreHorizontal size={13} />
      </button>
    </div>
  );
};

/** 高亮匹配词 */
function Highlight({ text, query }: { text: string; query: string }) {
  const terms = query
    .split(/\s+/)
    .map((t) => t.replace(/^(title:|tag:|path:|-)/i, ""))
    .filter((t) => t.length >= 1);
  if (terms.length === 0) return <>{text}</>;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) =>
        p && escaped.some((e) => new RegExp(e, "i").test(p)) ? (
          <mark key={i} className="search-mark">
            {p}
          </mark>
        ) : (
          p
        )
      )}
    </>
  );
}

const SearchResults: React.FC<{ hits: SearchHit[]; query: string; onOpen: (path: string) => void }> = ({
  hits,
  query,
  onOpen,
}) => (
  <div className="search-results">
    {hits.length === 0 && <div className="tree-empty">无匹配结果</div>}
    {hits.map((h) => (
      <div key={h.path} className="search-result" onClick={() => onOpen(h.path)}>
        <div className="search-result-title">
          <Highlight text={h.title} query={query} />
        </div>
        <div className="search-result-snippet">
          <Highlight text={h.snippet} query={query} />
        </div>
      </div>
    ))}
  </div>
);

export default function Sidebar() {
  const vault = useVaultStore();
  const ui = useUiStore();
  const [query, setQuery] = useState("");
  const [searchHistoryOpen, setSearchHistoryOpen] = useState(false);
  const [pluginOpen, setPluginOpen] = useState(false);
  // 监听设置面板发来的"打开插件管理"事件
  useEffect(() => {
    const handler = () => setPluginOpen(true);
    window.addEventListener("fn-open-plugins", handler);
    return () => window.removeEventListener("fn-open-plugins", handler);
  }, []);

  const openByPath = (path: string) => {
    // 点击搜索结果 → 提交搜索记录，再通过标签页打开
    if (vault.lastSearch) vault.commitSearch(vault.lastSearch.query);
    window.dispatchEvent(new CustomEvent("fn-open-note-path", { detail: path }));
    setQuery("");
  };

  const createNote = () => {
    window.dispatchEvent(new CustomEvent("fn-new-note"));
  };

  const renameNote = async (path: string) => {
    const oldName = path.split("/").pop()?.replace(/\.md$/, "") ?? path;
    const title = window.prompt("重命名为：", oldName);
    if (!title || title === oldName) return;
    await vault.renameNote(path, title);
  };

  const deleteNote = async (path: string) => {
    const ok = await confirmDialog(`确定删除「${path}」？文件将移入回收站。`);
    if (!ok) return;
    await vault.deleteNote(path);
  };

  const showingSearch = query.trim().length > 0;
  // 热门搜索：只显示搜索次数大于 4 的词（按次数降序取前 8）
  const hotSearches = Object.entries(vault.searchStats)
    .filter(([, c]) => c > 4)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  return (
    <aside className="sidebar" style={{ width: ui.sidebarWidth }}>
      {/* 笔记数量 + 收起 */}
      <div className="sidebar-header">
        <span className="vault-count">{vault.pages.length} 篇笔记</span>
        <button
          className="icon-btn"
          title="收起侧边栏"
          onClick={() => ui.toggleSidebar()}
        >
          <PanelLeftClose size={15} />
        </button>
      </div>

      {/* 新建笔记主按钮 */}
      <button className="new-note-btn" onClick={createNote} title="新建笔记 (Ctrl+N)">
        <Plus size={15} strokeWidth={2.5} /> 新建笔记
      </button>

      {/* 搜索 */}
      <div className="sidebar-search">
        <Search size={13} className="search-icon" />
        <input
          type="text"
          placeholder="搜索笔记…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            vault.doSearch(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && query.trim()) {
              vault.commitSearch(query);
            }
          }}
        />
        {query ? (
          <button
            className="search-clear"
            title="清除搜索"
            onClick={() => {
              setQuery("");
              vault.doSearch("");
            }}
          >
            <X size={12} />
          </button>
        ) : (
          <kbd className="search-kbd">Ctrl P</kbd>
        )}
      </div>

      {/* 页面 / 搜索结果 */}
      <div className="sidebar-section">
        <div className="sidebar-section-title">
          <span>{showingSearch ? "搜索结果" : "页面"}</span>
          {showingSearch && vault.lastSearch && (
            <span className="panel-count">{vault.lastSearch.hits.length}</span>
          )}
        </div>
        {showingSearch && vault.lastSearch ? (
          <SearchResults hits={vault.lastSearch.hits} query={vault.lastSearch.query} onOpen={openByPath} />
        ) : (
          <div className="tree-scroll">
            {vault.searchHistory.length > 0 && (
              <div className="search-history">
                <div
                  className="search-history-title"
                  onClick={() => setSearchHistoryOpen((o) => !o)}
                  title={searchHistoryOpen ? "收起最近搜索" : "展开最近搜索"}
                >
                  {searchHistoryOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  最近搜索
                  <span className="panel-count">{vault.searchHistory.length}</span>
                </div>
                {searchHistoryOpen &&
                  vault.searchHistory.slice(0, 8).map((h) => (
                    <div
                      key={h}
                      className="search-history-item"
                      onClick={() => {
                        setQuery(h);
                        vault.doSearch(h);
                        vault.commitSearch(h);
                      }}
                    >
                      <Search size={12} />
                      <span className="search-history-text">{h}</span>
                      <button
                        className="search-history-remove"
                        title="从最近搜索中移除"
                        onClick={(e) => {
                          e.stopPropagation();
                          vault.removeSearchHistory(h);
                        }}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
              </div>
            )}
            {/* 热门搜索（搜索次数多的词） */}
            {hotSearches.length > 0 && (
              <div className="tags-panel">
                <div className="tags-header">
                  <span>热门搜索</span>
                </div>
                <div className="tags-list">
                  {hotSearches.map(([word, count]) => (
                    <div
                      key={word}
                      className="tag-item"
                      onClick={() => {
                        setQuery(word);
                        vault.doSearch(word);
                        vault.commitSearch(word);
                      }}
                    >
                      <span className="tag-name">{word}</span>
                      <span className="tag-count">{count}次</span>
                      <button
                        className="tag-remove"
                        title={`移除 ${word}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          vault.removeSearchStat(word);
                        }}
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {vault.tree.length === 0 && <div className="tree-empty">空空如也，点击上方「新建笔记」开始记录</div>}
            {vault.tree.map((node) => (
              <FileTreeItem
                key={node.path}
                node={node}
                depth={0}
                activePath={vault.currentPath}
                onOpen={openByPath}
                onRename={renameNote}
                onDelete={deleteNote}
              />
            ))}
          </div>
        )}
      </div>

      {/* 底部工具 */}
      <div className="sidebar-footer">
        <span className="sidebar-footer-left">
          <button
            className="icon-btn"
            title="设置"
            onClick={() => window.dispatchEvent(new CustomEvent("fn-open-settings"))}
          >
            <Settings size={14} />
          </button>
          <button
            className="icon-btn"
            title="插件管理"
            onClick={() => setPluginOpen(true)}
          >
            <Puzzle size={14} />
          </button>
          <button
            className="icon-btn"
            title="回收站"
            onClick={() => window.dispatchEvent(new CustomEvent("fn-open-trash"))}
          >
            <Trash2 size={14} />
          </button>
        </span>
        <span className="sidebar-footer-left">
          <button
            className="icon-btn"
            title={ui.theme === "light" ? "切换到暗色主题" : "切换到亮色主题"}
            onClick={() => ui.toggleTheme()}
          >
            {ui.theme === "light" ? <Moon size={14} /> : <Sun size={14} />}
          </button>
        </span>
      </div>
      {pluginOpen && <PluginManager onClose={() => setPluginOpen(false)} />}
    </aside>
  );
}
