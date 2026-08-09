import { create } from "zustand";
import { api, Backlink, FileNode, PageInfo, SearchHit } from "../api";
import { flushEditors } from "../utils/writeQueue";

// 搜索防抖 + 请求序号（丢弃过期响应，避免快速输入时旧结果覆盖新结果）
let searchTimer: number | undefined;
let searchSeq = 0;

// 一次性迁移：清空旧版"每次输入都记录"留下的冗余搜索数据（仅执行一次）
try {
  if (!localStorage.getItem("fn-search-v2-cleared")) {
    localStorage.removeItem("fn-search-history");
    localStorage.removeItem("fn-search-stats");
    localStorage.setItem("fn-search-v2-cleared", "1");
  }
} catch {
  /* ignore */
}

interface VaultState {
  opened: boolean;
  tree: FileNode[];
  pages: PageInfo[];
  currentPath: string | null;
  currentTitle: string;
  /** 出链（已连接）：本文链接到谁 */
  backlinks: Backlink[];
  /** 入链（被链接）：谁链接到本文 */
  inlinks: Backlink[];
  lastSearch: { query: string; hits: SearchHit[] } | null;
  searchHistory: string[];
  /** 搜索热度：词 → 搜索次数（标签栏展示高频搜索） */
  searchStats: Record<string, number>;

  openVault: (path: string) => Promise<void>;
  createVault: (path: string) => Promise<void>;
  refreshTree: () => Promise<void>;
  refreshPages: () => Promise<void>;
  openNote: (path: string) => Promise<string>;
  createNote: (title: string, folder?: string) => Promise<string>;
  saveNote: (content: string) => Promise<void>;
  renameNote: (oldRel: string, newTitle: string) => Promise<void>;
  deleteNote: (path: string) => Promise<void>;
  refreshBacklinks: (path: string) => Promise<void>;
  doSearch: (query: string) => Promise<void>;
  commitSearch: (query: string) => void;
  removeSearchHistory: (query: string) => void;
  clearSearchHistory: () => void;
  removeSearchStat: (query: string) => void;
}

export const useVaultStore = create<VaultState>((set, get) => ({
  opened: false,
  tree: [],
  pages: [],
  currentPath: null,
  currentTitle: "",
  backlinks: [],
  inlinks: [],
  lastSearch: null,
  searchHistory: (() => {
    try {
      return JSON.parse(localStorage.getItem("fn-search-history") || "[]");
    } catch {
      return [];
    }
  })(),
  searchStats: (() => {
    try {
      return JSON.parse(localStorage.getItem("fn-search-stats") || "{}");
    } catch {
      return {};
    }
  })(),

  async openVault(path) {
    localStorage.setItem("fn-vault-path", path);
    const tree = await api.vaultOpen(path);
    const pages = await api.notesList();
    set({ opened: true, tree, pages, currentPath: null, currentTitle: "", backlinks: [], inlinks: [] });
  },

  async createVault(path) {
    localStorage.setItem("fn-vault-path", path);
    const tree = await api.vaultCreate(path);
    const pages = await api.notesList();
    set({ opened: true, tree, pages, currentPath: null, currentTitle: "", backlinks: [], inlinks: [] });
  },

  async refreshTree() {
    const tree = await api.vaultTree();
    set({ tree });
  },

  async refreshPages() {
    const pages = await api.notesList();
    set({ pages });
  },

  async openNote(path) {
    const content = await api.fileRead(path);
    // 标题/反向链接统一以文件名为准（与侧边栏/标签页/图谱一致）
    const name = path.split("/").pop()?.replace(/\.md$/, "") ?? path;
    set({ currentPath: path, currentTitle: name });
    get().refreshBacklinks(path);
    return content;
  },

  async createNote(title, folder) {
    const rel = await api.noteCreate(title, folder);
    await get().refreshTree();
    await get().refreshPages();
    return rel;
  },

  async saveNote(content) {
    const { currentPath } = get();
    if (!currentPath) return;
    await api.fileSave(currentPath, content);
    await get().refreshPages();
  },

  async renameNote(oldRel, newTitle) {
    await flushEditors();
    const dir = oldRel.includes("/") ? oldRel.substring(0, oldRel.lastIndexOf("/")) : "";
    const newRel = dir ? `${dir}/${newTitle}.md` : `${newTitle}.md`;
    await api.noteRename(oldRel, newRel);
    window.dispatchEvent(
      new CustomEvent("fn-note-renamed", { detail: { old: oldRel, new: newRel } })
    );
    await get().refreshTree();
    await get().refreshPages();
    if (get().currentPath === oldRel) {
      set({ currentPath: newRel, currentTitle: newTitle });
      get().refreshBacklinks(newRel);
    }
  },

  async deleteNote(path) {
    await flushEditors();
    await api.noteDelete(path);
    window.dispatchEvent(new CustomEvent("fn-note-deleted", { detail: path }));
    if (get().currentPath === path) {
      set({ currentPath: null, currentTitle: "", backlinks: [] });
    }
    await get().refreshTree();
    await get().refreshPages();
  },

  async refreshBacklinks(path) {
    const [backlinks, inlinks] = await Promise.all([
      api.linksOut(path),
      api.backlinks(path).catch(() => [] as Backlink[]),
    ]);
    if (get().currentPath === path) set({ backlinks, inlinks });
  },

  async doSearch(query) {
    if (searchTimer) window.clearTimeout(searchTimer);
    const q = query;
    const seq = ++searchSeq;
    if (!q.trim()) {
      set({ lastSearch: null });
      return;
    }
    // 180ms 防抖：等待输入稳定后再查（不记录历史/热度）
    searchTimer = window.setTimeout(async () => {
      try {
        const hits = await api.search(q);
        if (seq !== searchSeq) return; // 已有更新的请求，丢弃本次结果
        set({ lastSearch: { query: q, hits } });
      } catch {
        /* 忽略过期请求错误 */
      }
    }, 180);
  },

  // 提交搜索（点击结果 / 回车时调用）：记录最近搜索 + 累计搜索热度
  commitSearch(query) {
    const q = query.trim();
    if (!q) return;
    const history = [q, ...get().searchHistory.filter((h) => h !== q)].slice(0, 20);
    localStorage.setItem("fn-search-history", JSON.stringify(history));
    const stats = { ...get().searchStats };
    stats[q] = (stats[q] ?? 0) + 1;
    localStorage.setItem("fn-search-stats", JSON.stringify(stats));
    set({ searchHistory: history, searchStats: stats });
  },

  // 移除单条搜索历史
  removeSearchHistory(query) {
    const history = get().searchHistory.filter((h) => h !== query);
    localStorage.setItem("fn-search-history", JSON.stringify(history));
    set({ searchHistory: history });
  },

  // 清空全部搜索历史
  clearSearchHistory() {
    localStorage.setItem("fn-search-history", JSON.stringify([]));
    set({ searchHistory: [] });
  },

  // 移除单条搜索热度记录（标签栏）
  removeSearchStat(query) {
    const stats = { ...get().searchStats };
    delete stats[query];
    localStorage.setItem("fn-search-stats", JSON.stringify(stats));
    set({ searchStats: stats });
  },
}));
