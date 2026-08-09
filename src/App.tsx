import { lazy, SetStateAction, Suspense, useCallback, useEffect, useRef, useState } from "react";
import Sidebar from "./components/Sidebar";
import BacklinksPanel from "./components/BacklinksPanel";
import WelcomeScreen from "./components/WelcomeScreen";
import CommandPalette from "./components/CommandPalette";
import TemplatePicker from "./components/TemplatePicker";
import TabBar, { TabState as TabBarTab } from "./components/TabBar";
import { useVaultStore } from "./store/vault";
import { useUiStore } from "./store/ui";
import { PluginCommandItem } from "./store/ui";
import { parseNote, serializeNote } from "./utils/markdown";
import { confirmDialog } from "./utils/confirm";
import { renderTemplate, dailyNoteTemplate, todayTitle } from "./utils/template";
import { buildShortcutMap, parseEventCombo, GLOBAL_COMMANDS } from "./utils/shortcuts";
import { api } from "./api";
import { FileText, Share2, Focus, Plus, PanelLeftOpen, Trash2 } from "lucide-react";
import { SlidersHorizontal } from "lucide-react";
import { DatabaseData } from "./components/database/types";
import { isDatabasePath, loadDatabase, createDatabase } from "./utils/database";
import { CanvasData } from "./utils/canvas";
import { isCanvasPath, loadCanvas, createCanvas } from "./utils/canvas";
import SyncSettings from "./components/SyncSettings";
import CollabSettings from "./components/CollabSettings";
import SettingsModal from "./components/SettingsModal";
import ShortcutsModal from "./components/ShortcutsModal";
import ShortcutsSettings from "./components/ShortcutsSettings";
import { CollabClient } from "./collab/client";
import { createWriteQueue, flushEditors } from "./utils/writeQueue";
import { noteCreationTarget, resolvePageReference } from "./utils/noteLinks";
import NoteProperties from "./components/NoteProperties";
import TrashModal from "./components/TrashModal";

const Editor = lazy(() => import("./components/Editor"));
const GraphView = lazy(() => import("./components/GraphView"));
const DatabaseView = lazy(() => import("./components/database/DatabaseView"));
const CanvasView = lazy(() => import("./components/canvas/CanvasView"));

type MainView = "editor" | "graph";

type TabKind = "note" | "database" | "canvas";

interface TabState {
  id: string;
  path: string;
  title: string;
  kind: TabKind;
  body: string;
  frontmatter: string;
  tags: string[];
  dbData: DatabaseData | null;
  canvasData: CanvasData | null;
  revision?: number;
}

function newTabId(): string {
  return `tab${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const draftKey = (path: string) => `fn-draft:${localStorage.getItem("fn-vault-path")}:${path}`;
const sessionKey = () => `fn-session:${localStorage.getItem("fn-vault-path")}`;
const notifyError = (error: unknown) => window.dispatchEvent(new CustomEvent("fn-toast", { detail: String(error) }));

export default function App() {
  const opened = useVaultStore((s) => s.opened);
  const createNote = useVaultStore((s) => s.createNote);
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const docPanelOpen = useUiStore((s) => s.docPanelOpen);
  const setDocPanelOpen = useUiStore((s) => s.setDocPanelOpen);
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);

  const [tabs, setTabsState] = useState<TabState[]>([]);
  const tabsRef = useRef<TabState[]>([]);
  const setTabs = useCallback((update: SetStateAction<TabState[]>) => {
    const next = typeof update === "function" ? update(tabsRef.current) : update;
    tabsRef.current = next;
    setTabsState(next);
  }, []);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [view, setView] = useState<MainView>("editor");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [collabOpen, setCollabOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcutSettingsOpen, setShortcutSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const [collabConnected, setCollabConnected] = useState(false);
  const [collabOnline, setCollabOnline] = useState<string[]>([]);
  const [focusMode, setFocusMode] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [outline, setOutline] = useState<{ level: number; text: string }[]>([]);
  const writes = useRef(createWriteQueue());
  const pendingWrites = useRef(new Map<string, { timer: number; tab: TabState; raw: string }>());
  const navigationSeq = useRef(0);
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  const [sessionReady, setSessionReady] = useState(false);
  const restoreStarted = useRef(false);

  const persistTab = useCallback(async (tab: TabState, raw: string) => {
    const key = draftKey(tab.path);
    try { localStorage.setItem(key, raw); } catch { /* Disk save remains available if browser storage is full. */ }
    try {
      await writes.current.enqueue(tab.id, () => api.fileSave(tab.path, raw));
      if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
      setSaveErrors(previous => {
        const next = { ...previous }; delete next[tab.path]; return next;
      });
    } catch (error) {
      setSaveErrors(previous => ({ ...previous, [tab.path]: String(error) }));
      throw error;
    }
  }, []);

  const scheduleSave = useCallback((tab: TabState, raw: string) => {
    try { localStorage.setItem(draftKey(tab.path), raw); } catch { /* keep in-memory data */ }
    const previous = pendingWrites.current.get(tab.id);
    if (previous) window.clearTimeout(previous.timer);
    const timer = window.setTimeout(() => {
      pendingWrites.current.delete(tab.id);
      void persistTab(tab, raw).catch(notifyError);
    }, 500);
    pendingWrites.current.set(tab.id, { timer, tab, raw });
  }, [persistTab]);

  useEffect(() => {
    const flush = (event: Event) => {
      const detail = (event as CustomEvent<{ promises: Promise<void>[] }>).detail;
      for (const { timer, tab, raw } of pendingWrites.current.values()) {
        window.clearTimeout(timer);
        detail.promises.push(persistTab(tab, raw));
      }
      pendingWrites.current.clear();
      detail.promises.push(writes.current.idle());
    };
    window.addEventListener("fn-flush-editor", flush);
    return () => window.removeEventListener("fn-flush-editor", flush);
  }, [persistTab]);

  const selectTab = useCallback((tab: TabState | undefined) => {
    setActiveTabId(tab?.id ?? null);
    setOutline([]);
    useVaultStore.setState({ currentPath: tab?.path ?? null, currentTitle: tab?.title ?? "", backlinks: [], inlinks: [] });
    if (tab?.kind === "note") void useVaultStore.getState().refreshBacklinks(tab.path).catch(notifyError);
  }, []);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;
  const currentPath = activeTab?.path ?? null;
  const changeView = useCallback(async (next: MainView) => {
    try { await flushEditors(); setView(next); }
    catch (error) { notifyError(`保存失败，无法切换视图：${error}`); }
  }, []);

  const openByPath = useCallback(
    async (path: string) => {
      const seq = ++navigationSeq.current;
      await flushEditors();
      if (seq !== navigationSeq.current) return;
      setView("editor");
      const existing = tabsRef.current.find((t) => t.path === path);
      if (existing) {
        selectTab(existing);
        return;
      }
      let tab: TabState;
      if (isCanvasPath(path)) {
        let canvasData = await loadCanvas(path);
        const draft = localStorage.getItem(draftKey(path));
        if (draft !== null) canvasData = JSON.parse(draft);
        tab = {
          id: newTabId(), path, title: path.split("/").pop()?.replace(/\.canvas\.json$/, "") ?? path,
          kind: "canvas", body: "", frontmatter: "", tags: [], dbData: null, canvasData,
        };
      } else if (isDatabasePath(path)) {
        let dbData = await loadDatabase(path);
        const draft = localStorage.getItem(draftKey(path));
        if (draft !== null) dbData = JSON.parse(draft);
        tab = {
          id: newTabId(), path, title: dbData.name ?? path,
          kind: "database", body: "", frontmatter: "", tags: [], dbData, canvasData: null,
        };
      } else {
        const saved = await api.fileRead(path);
        const draft = localStorage.getItem(draftKey(path));
        const raw = draft ?? saved;
        if (draft !== null) window.dispatchEvent(new CustomEvent("fn-toast", { detail: "已恢复上次未成功保存的草稿" }));
        const parsed = parseNote(raw, path.split("/").pop()?.replace(/\.md$/, "") ?? path);
        // 标签标题跟随文件名（与侧边栏一致，避免 frontmatter 标题与文件名不一致造成困惑）
        const fileName = path.split("/").pop()?.replace(/\.(md|canvas\.json|json)$/i, "") ?? path;
        tab = {
          id: newTabId(), path, title: fileName,
          kind: "note", body: parsed.body, frontmatter: parsed.frontmatter, tags: parsed.tags,
          dbData: null, canvasData: null,
        };
      }
      if (seq !== navigationSeq.current) return;
      const duplicate = tabsRef.current.find(t => t.path === path);
      if (!duplicate) setTabs((prev) => [...prev, tab]);
      selectTab(duplicate ?? tab);
    },
    [selectTab, setTabs]
  );

  const openByTitle = useCallback(
    async (title: string) => {
      const pages = useVaultStore.getState().pages;
      const from = useVaultStore.getState().currentPath ?? "";
      const match = resolvePageReference(pages, title, from);
      if (match) {
        await openByPath(match.path);
        const heading = title.split("#")[1]?.split("|")[0];
        if (heading) window.setTimeout(() => window.dispatchEvent(new CustomEvent("fn-scroll-to-heading", { detail: heading })), 50);
      } else {
        const target = noteCreationTarget(title, from);
        if (!target) {
          notifyError(`无法定位链接「${title}」，请检查路径或同名笔记`);
          return;
        }
        const sameName = pages.filter(page => page.title.toLowerCase() === target.title.toLowerCase());
        if (!target.folder && sameName.length > 1) {
          notifyError(`「${target.title}」对应多个笔记，请在链接中写明文件夹路径`);
          return;
        }
        const rel = await createNote(target.title, target.folder);
        await openByPath(rel);
      }
    },
    [openByPath, createNote]
  );

  const closeTab = useCallback(
    async (id: string) => {
      try {
        await flushEditors();
        const previous = tabsRef.current;
        const idx = previous.findIndex(t => t.id === id);
        if (idx < 0) return;
        const next = previous.filter(t => t.id !== id);
        if (activeTabId === id) selectTab(next[Math.min(idx, next.length - 1)]);
        setTabs(next);
      } catch (error) { notifyError(`保存失败，标签页保持打开：${error}`); }
    },
    [activeTabId, selectTab, setTabs]
  );

  const activateTab = useCallback(
    (id: string) => {
      const tab = tabsRef.current.find((t) => t.id === id);
      if (!tab) return;
      void openByPath(tab.path).catch(notifyError);
    },
    [openByPath]
  );

  const handleSave = useCallback(
    async (md: string, docKey?: string) => {
      const tab = tabsRef.current.find(t => t.id === docKey);
      if (!tab || tab.kind !== "note") return;
      const raw = serializeNote(
        { title: tab.title, tags: tab.tags, body: tab.body, frontmatter: tab.frontmatter },
        md
      );
      const parsed = parseNote(raw, tab.title);
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tab.id
            ? { ...t, body: md, frontmatter: parsed.frontmatter }
            : t
        )
      );
      await persistTab(tab, raw);
      void useVaultStore.getState().refreshPages().catch(notifyError);
      if (useVaultStore.getState().currentPath === tab.path) {
        void useVaultStore.getState().refreshBacklinks(tab.path).catch(notifyError);
      }
    },
    [persistTab, setTabs]
  );

  const saveProperties = useCallback(async (frontmatter: string) => {
    await flushEditors();
    const tab = tabsRef.current.find(t => t.id === activeTabId);
    if (!tab || tab.kind !== "note") throw new Error("笔记已关闭");
    const raw = serializeNote({ title: tab.title, tags: tab.tags, body: tab.body, frontmatter }, tab.body);
    const parsed = parseNote(raw, tab.title);
    setTabs(previous => previous.map(t => t.id === tab.id ? { ...t, frontmatter: parsed.frontmatter, tags: parsed.tags } : t));
    await persistTab(tab, raw);
    await useVaultStore.getState().refreshPages();
    await useVaultStore.getState().refreshBacklinks(tab.path);
  }, [activeTabId, persistTab, setTabs]);

  // 启动时自动恢复上次打开的笔记库（无需每次导入文件夹）
  useEffect(() => {
    const saved = localStorage.getItem("fn-vault-path");
    if (saved && !useVaultStore.getState().opened) {
      useVaultStore.getState().openVault(saved).catch(() => {
        // 路径已失效（文件夹被移动/删除）→ 清除记录，回到欢迎页让用户重新选择
        localStorage.removeItem("fn-vault-path");
      });
    }
  }, []);

  // 打开 vault 后恢复已启用插件的沙箱（Worker）
  useEffect(() => {
    if (!opened) return;
    import("./plugins/sandbox").then((m) => m.initEnabledSandboxes());
  }, [opened]);

  useEffect(() => {
    const refresh = () => {
      void useVaultStore.getState().refreshTree().catch(notifyError);
      void useVaultStore.getState().refreshPages().catch(notifyError);
    };
    const openTrash = () => setTrashOpen(true);
    window.addEventListener("fn-vault-files-changed", refresh);
    window.addEventListener("fn-open-trash", openTrash);
    return () => {
      window.removeEventListener("fn-vault-files-changed", refresh);
      window.removeEventListener("fn-open-trash", openTrash);
    };
  }, []);

  // Only paths are persisted as the workspace; failed writes have separate recovery drafts.
  useEffect(() => {
    if (!opened || restoreStarted.current) return;
    restoreStarted.current = true;
    void (async () => {
      try {
        const session = JSON.parse(localStorage.getItem(sessionKey()) || "{}");
        const paths: string[] = Array.isArray(session.paths) ? session.paths.filter((p: unknown) => typeof p === "string") : [];
        for (const path of paths) {
          try { await openByPath(path); } catch { /* Removed files do not block restoring other tabs. */ }
        }
        if (typeof session.activePath === "string" && tabsRef.current.some(t => t.path === session.activePath)) {
          await openByPath(session.activePath);
        }
      } catch (error) { notifyError(error); }
      finally { setSessionReady(true); }
    })();
  }, [opened, openByPath]);

  useEffect(() => {
    if (!sessionReady) return;
    try { localStorage.setItem(sessionKey(), JSON.stringify({ paths: tabs.map(t => t.path), activePath: currentPath })); }
    catch { /* Session state is optional. */ }
  }, [tabs, currentPath, sessionReady]);

  // Tauri close waits for disk writes, and leaves the window open on failure.
  useEffect(() => {
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      const appWindow = getCurrentWindow();
      const off = await appWindow.onCloseRequested(async event => {
        event.preventDefault();
        try {
          await flushEditors();
          await writes.current.idle();
        } catch (error) {
          notifyError(`保存失败，请重试后关闭：${error}`);
          return;
        }
        try { await appWindow.destroy(); }
        catch (error) { notifyError(`笔记已保存，但关闭窗口失败：${error}`); }
      });
      if (stopped) off(); else unlisten = off;
    }).catch(() => undefined);
    return () => { stopped = true; unlisten?.(); };
  }, []);

  // 应用自定义背景（启动时恢复）
  useEffect(() => {
    import("./utils/theme").then((m) => m.applyBackground());
  }, []);

  // 监听 wikilink 点击事件
  useEffect(() => {
    const handler = (e: Event) => {
      const title = (e as CustomEvent).detail;
      if (typeof title === "string") void openByTitle(title).catch(notifyError);
    };
    window.addEventListener("fn-open-note", handler);
    return () => window.removeEventListener("fn-open-note", handler);
  }, [openByTitle]);

  // 侧边栏/搜索结果：按路径打开（标签页系统）
  useEffect(() => {
    const handler = (e: Event) => {
      const path = (e as CustomEvent).detail;
      if (typeof path === "string") void openByPath(path).catch(notifyError);
    };
    window.addEventListener("fn-open-note-path", handler);
    return () => window.removeEventListener("fn-open-note-path", handler);
  }, [openByPath]);

  // 监听页面创建事件（[[ 补全中创建新页）
  useEffect(() => {
    const handler = (e: Event) => {
      const { title, path } = (e as CustomEvent).detail;
      if (typeof path === "string") {
        void useVaultStore.getState().refreshPages().then(() => openByPath(path)).catch(notifyError);
      } else if (typeof title === "string") {
        void openByTitle(title).catch(notifyError);
      }
    };
    window.addEventListener("fn-page-created", handler);
    return () => window.removeEventListener("fn-page-created", handler);
  }, [openByTitle]);

  // 笔记删除/重命名时同步关闭或更新标签页
  useEffect(() => {
    const onDeleted = (e: Event) => {
      const path = (e as CustomEvent).detail as string;
      if (typeof path !== "string") return;
      const previous = tabsRef.current;
      const hit = previous.find(t => t.path === path);
      const next = previous.filter(t => t.path !== path);
      if (hit?.id === activeTabId) selectTab(next[0]);
      setTabs(next);
      localStorage.removeItem(draftKey(path));
    };
    const onRenamed = (e: Event) => {
      const { old: oldPath, new: newPath } = (e as CustomEvent).detail ?? {};
      if (!oldPath || !newPath) return;
      // 重命名后同步更新标签页路径与标题（标题 = 新文件名）
      const newName = newPath.split("/").pop()?.replace(/\.(md|canvas\.json|json)$/i, "") ?? newPath;
      setTabs((prev) =>
        prev.map((t) => (t.path === oldPath ? { ...t, path: newPath, title: newName } : t))
      );
    };
    window.addEventListener("fn-note-deleted", onDeleted);
    window.addEventListener("fn-note-renamed", onRenamed);
    return () => {
      window.removeEventListener("fn-note-deleted", onDeleted);
      window.removeEventListener("fn-note-renamed", onRenamed);
    };
  }, [activeTabId, selectTab, setTabs]);

  // 全局快捷键分发（自定义快捷键系统）
  useEffect(() => {
    const map = buildShortcutMap();
    const byCombo = new Map<string, string>();
    map.forEach((combo, id) => {
      if (combo) byCombo.set(combo, id);
    });
    const handler = (e: KeyboardEvent) => {
      // 快捷键录制模式下不拦截（设置面板"快捷键自定义"内正在录组合键）
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest(".shortcut-record.recording")) return;
      // 输入框内不拦截普通快捷键
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      const combo = parseEventCombo(e);
      const id = byCombo.get(combo);
      if (!id) return;
      e.preventDefault();
      const cmd = GLOBAL_COMMANDS.find((c) => c.id === id);
      cmd?.emit();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // 命令面板事件：切换视图 / 新建笔记
  useEffect(() => {
    const onSwitch = (e: Event) => {
      const v = (e as CustomEvent).detail;
      if (v === "graph" || v === "editor") void changeView(v);
    };
    const onNewNote = (e: Event) => {
      const detail = (e as CustomEvent).detail as { daily?: boolean } | undefined;
      if (detail?.daily) {
        createDailyNote();
      } else {
        setPickerOpen(true);
      }
    };
    window.addEventListener("fn-switch-view", onSwitch);
    window.addEventListener("fn-new-note", onNewNote);
    return () => {
      window.removeEventListener("fn-switch-view", onSwitch);
      window.removeEventListener("fn-new-note", onNewNote);
    };
  }, [changeView]);

  // 沙箱插件：按标题打开笔记 + toast 通知
  useEffect(() => {
    const onOpenNoteTitle = (e: Event) => {
      const title = (e as CustomEvent).detail as string;
      const pages = useVaultStore.getState().pages;
      const hit = pages.find(
        (p) => p.title === title || p.path.toLowerCase().endsWith(`/${title.toLowerCase()}.md`) || p.path === `${title}.md`
      );
      if (hit) {
        window.dispatchEvent(new CustomEvent("fn-open-note-path", { detail: hit.path }));
      } else {
        window.dispatchEvent(new CustomEvent("fn-toast", { detail: `未找到笔记「${title}」` }));
      }
    };
    const onToast = (e: Event) => {
      const msg = String((e as CustomEvent).detail ?? "");
      if (!msg) return;
      setToast(msg);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), 3500);
    };
    window.addEventListener("fn-open-note-title", onOpenNoteTitle);
    window.addEventListener("fn-toast", onToast);
    return () => {
      window.removeEventListener("fn-open-note-title", onOpenNoteTitle);
      window.removeEventListener("fn-toast", onToast);
    };
  }, []);

  const createDailyNote = useCallback(async () => {
    const t = todayTitle();
    const existing = useVaultStore.getState().pages.find(page => page.path === `${t}.md`);
    if (existing) { await openByPath(existing.path); return; }
    const custom = await api.templateRead("每日笔记").catch(() => null);
    const tpl = custom ?? dailyNoteTemplate();
    const content = renderTemplate(tpl, { title: t });
    const rel = await createNote(t);
    await api.fileSave(rel, content);
    await openByPath(rel);
  }, [createNote, openByPath]);

  // Each tab owns a separate timer; switching documents cannot cancel another save.
  const handleDbChange = useCallback((data: DatabaseData) => {
    const tab = tabsRef.current.find(t => t.id === activeTabId);
    if (!tab || tab.kind !== "database") return;
    setTabs((prev) => prev.map(t => t.id === tab.id ? { ...t, dbData: data } : t));
    scheduleSave(tab, JSON.stringify(data, null, 2));
  }, [activeTabId, scheduleSave, setTabs]);

  // 画布保存（防抖 800ms）
  const handleCanvasChange = useCallback((data: CanvasData) => {
    const tab = tabsRef.current.find(t => t.id === activeTabId);
    if (!tab || tab.kind !== "canvas") return;
    setTabs((prev) => prev.map(t => t.id === tab.id ? { ...t, canvasData: data } : t));
    scheduleSave(tab, JSON.stringify(data, null, 2));
  }, [activeTabId, scheduleSave, setTabs]);

  // 新建画布命令
  useEffect(() => {
    const handler = async () => {
      const name = window.prompt("画布名称：", "我的画布");
      if (!name) return;
      const path = await createCanvas(name);
      await vault_refresh();
      await openByPath(path);
    };
    window.addEventListener("fn-create-canvas", handler);
    return () => window.removeEventListener("fn-create-canvas", handler);
  }, [openByPath]);

  // 新建数据库命令
  useEffect(() => {
    const handler = async () => {
      const name = window.prompt("数据库名称：", "我的数据库");
      if (!name) return;
      const path = await createDatabase(name);
      await vault_refresh();
      await openByPath(path);
    };
    window.addEventListener("fn-create-database", handler);
    return () => window.removeEventListener("fn-create-database", handler);
  }, [openByPath]);

  const vault_refresh = async () => {
    const s = useVaultStore.getState();
    await s.refreshTree();
    await s.refreshPages();
  };

  // 插件：主题 CSS 注入 / 命令注册
  useEffect(() => {
    const onTheme = (e: Event) => {
      const css = (e as CustomEvent).detail as string | null;
      let style = document.getElementById("fn-plugin-theme") as HTMLStyleElement | null;
      if (!css) {
        style?.remove();
        return;
      }
      if (!style) {
        style = document.createElement("style");
        style.id = "fn-plugin-theme";
        document.head.appendChild(style);
      }
      style.textContent = css;
    };
    const onCommands = (e: Event) => {
      const cmds = (e as CustomEvent).detail as PluginCommandItem[];
      useUiStore.getState().setPluginCommands(cmds ?? []);
    };
    window.addEventListener("fn-plugin-theme", onTheme);
    window.addEventListener("fn-plugin-commands", onCommands);
    return () => {
      window.removeEventListener("fn-plugin-theme", onTheme);
      window.removeEventListener("fn-plugin-commands", onCommands);
    };
  }, []);

  // 历史恢复后重载当前笔记
  useEffect(() => {
    const handler = (event: Event) => {
      const path = (event as CustomEvent).detail || useVaultStore.getState().currentPath;
      if (!path) return;
      void api.fileRead(path).then(raw => {
        const parsed = parseNote(raw, path);
        setTabs(previous => previous.map(tab => tab.path === path ? {
          ...tab, body: parsed.body, frontmatter: parsed.frontmatter, tags: parsed.tags,
          revision: (tab.revision ?? 0) + 1,
        } : tab));
        setReloadKey(k => k + 1);
        void useVaultStore.getState().refreshPages().catch(notifyError);
        void useVaultStore.getState().refreshBacklinks(path).catch(notifyError);
      }).catch(notifyError);
    };
    window.addEventListener("fn-reload-note", handler);
    return () => window.removeEventListener("fn-reload-note", handler);
  }, [setTabs]);

  // 打开同步设置
  useEffect(() => {
    const handler = () => setSyncOpen(true);
    window.addEventListener("fn-open-sync", handler);
    return () => window.removeEventListener("fn-open-sync", handler);
  }, []);

  // 打开指定路径（数据库嵌入"打开"按钮）
  useEffect(() => {
    const handler = (e: Event) => {
      const path = (e as CustomEvent).detail;
      if (typeof path === "string") void openByPath(path).catch(notifyError);
    };
    window.addEventListener("fn-open-path", handler);
    return () => window.removeEventListener("fn-open-path", handler);
  }, [openByPath]);

  // 死链一键创建页面
  useEffect(() => {
    const handler = async (e: Event) => {
      const title = (e as CustomEvent).detail;
      if (typeof title !== "string" || !title.trim()) return;
      const ok = await confirmDialog(`创建页面「${title}」？`);
      if (!ok) return;
      const rel = await createNote(title.trim());
      await openByPath(rel);
    };
    window.addEventListener("fn-create-note-title", handler);
    return () => window.removeEventListener("fn-create-note-title", handler);
  }, [createNote, openByPath]);

  // 协作连接状态监听
  useEffect(() => {
    const client = CollabClient.get();
    const off = client.on((e) => {
      if (e.type === "status") {
        setCollabConnected(Boolean((e.data as any)?.connected));
      }
      if (e.type === "presence") {
        setCollabOnline(e.data as string[]);
      }
    });
    setCollabConnected(client.connected);
    return off;
  }, []);

  // 远程内容应用后同步 tab body
  const handleRemoteContent = useCallback((md: string) => {
    const path = useVaultStore.getState().currentPath;
    if (!path) return;
    setTabs((prev) => prev.map((t) => (t.path === path ? { ...t, body: md } : t)));
  }, []);

  // 打开协作设置
  useEffect(() => {
    const handler = () => setCollabOpen(true);
    window.addEventListener("fn-open-collab", handler);
    return () => window.removeEventListener("fn-open-collab", handler);
  }, []);

  // 打开快捷键参考
  useEffect(() => {
    const handler = () => setShortcutsOpen(true);
    window.addEventListener("fn-open-shortcuts", handler);
    return () => window.removeEventListener("fn-open-shortcuts", handler);
  }, []);

  // 快捷键系统对应的事件监听
  useEffect(() => {
    const onPalette = () => setCommandPaletteOpen(true);
    const onFocusSearch = () =>
      document.querySelector<HTMLInputElement>(".sidebar-search input")?.focus();
    const onToggleTheme = () => useUiStore.getState().toggleTheme();
    const onFocusMode = () => setFocusMode((f) => !f);
    window.addEventListener("fn-command-palette", onPalette);
    window.addEventListener("fn-focus-search", onFocusSearch);
    window.addEventListener("fn-toggle-theme", onToggleTheme);
    window.addEventListener("fn-focus-mode", onFocusMode);
    return () => {
      window.removeEventListener("fn-command-palette", onPalette);
      window.removeEventListener("fn-focus-search", onFocusSearch);
      window.removeEventListener("fn-toggle-theme", onToggleTheme);
      window.removeEventListener("fn-focus-mode", onFocusMode);
    };
  }, [setCommandPaletteOpen]);

  // 打开快捷键设置
  useEffect(() => {
    const handler = () => setShortcutSettingsOpen(true);
    window.addEventListener("fn-open-shortcut-settings", handler);
    return () => window.removeEventListener("fn-open-shortcut-settings", handler);
  }, []);

  // 侧边栏设置按钮 → 打开设置面板
  useEffect(() => {
    const handler = () => setSettingsOpen(true);
    window.addEventListener("fn-open-settings", handler);
    return () => window.removeEventListener("fn-open-settings", handler);
  }, []);

  if (!opened) {
    return <WelcomeScreen />;
  }

  const tabItems: TabBarTab[] = tabs.map((t) => ({ id: t.id, path: t.path, title: t.title }));

  return (
    <div className={`app-shell ${focusMode ? "focus-mode" : ""}`}>
      {!focusMode && !sidebarCollapsed && <Sidebar />}
      <CommandPalette />
      {pickerOpen && <TemplatePicker onClose={() => setPickerOpen(false)} />}
      {syncOpen && <SyncSettings onClose={() => setSyncOpen(false)} />}
      {shortcutsOpen && <ShortcutsModal onClose={() => setShortcutsOpen(false)} />}
      {shortcutSettingsOpen && <ShortcutsSettings onClose={() => setShortcutSettingsOpen(false)} />}
      {toast && <div className="app-toast">{toast}</div>}
      {collabOpen && (
        <CollabSettings
          onClose={() => setCollabOpen(false)}
          currentPath={useVaultStore.getState().currentPath}
        />
      )}
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
      {propertiesOpen && activeTab?.kind === "note" && <NoteProperties frontmatter={activeTab.frontmatter}
        onSave={saveProperties} onClose={() => setPropertiesOpen(false)} />}
      {trashOpen && <TrashModal onClose={() => setTrashOpen(false)} />}
      <div className="main-row">
      <main className="main-area">
        {Object.keys(saveErrors).length > 0 && <div role="alert" className="save-error-banner">
          有 {Object.keys(saveErrors).length} 个文件未保存成功，请检查磁盘后重试。
          <button onClick={() => {
            for (const path of Object.keys(saveErrors)) {
              const tab = tabsRef.current.find(t => t.path === path);
              const raw = localStorage.getItem(draftKey(path));
              if (tab && raw !== null) void persistTab(tab, raw).catch(notifyError);
            }
          }}>重试保存</button>
        </div>}
        <div className="topbar">
          {sidebarCollapsed && (
            <button
              className="topbar-icon sidebar-reopen-btn"
              title="展开侧边栏"
              aria-label="展开侧边栏"
              onClick={() => toggleSidebar()}
            >
              <PanelLeftOpen size={16} />
            </button>
          )}
          <TabBar tabs={tabItems} activeId={activeTabId} onActivate={activateTab} onClose={closeTab} />
          <div className="topbar-actions">
            <button className="topbar-icon" title="回收站" onClick={() => setTrashOpen(true)}><Trash2 size={15} /></button>
            {activeTab?.kind === "note" && <button className="topbar-icon" title="编辑笔记属性" onClick={() => setPropertiesOpen(true)}>
              <SlidersHorizontal size={15} /> 属性
            </button>}
            <div className="view-seg">
              <button
                className={view === "editor" ? "active" : ""}
                onClick={() => void changeView("editor")}
                title="编辑器"
              >
                <FileText size={13} /> 编辑
              </button>
              <button
                className={view === "graph" ? "active" : ""}
                onClick={() => void changeView("graph")}
                title="知识图谱"
              >
                <Share2 size={13} /> 图谱
              </button>
            </div>
            <button
              className={`topbar-icon ${focusMode ? "active" : ""}`}
              onClick={() => setFocusMode((f) => !f)}
              title="专注模式 (Ctrl+Shift+F)"
            >
              <Focus size={15} />
            </button>
            <div className="collab-status" title="实时协作状态">
              <span
                className={`collab-dot ${collabConnected ? "on" : ""}`}
                onClick={() => setCollabOpen(true)}
              />
              {collabConnected && collabOnline.length > 0 && (
                <span className="collab-count">{collabOnline.length}</span>
              )}
            </div>
          </div>
        </div>
        <Suspense fallback={<div className="empty-state">正在加载视图…</div>}>
        {view === "editor" ? (
          activeTab?.kind === "canvas" && currentPath ? (
            <CanvasView key={activeTab.id} data={activeTab.canvasData!} onChange={handleCanvasChange} />
          ) : activeTab?.kind === "database" && currentPath ? (
            <DatabaseView key={activeTab.id} data={activeTab.dbData!} onChange={handleDbChange} />
          ) : activeTab?.kind === "note" && currentPath ? (
            <Editor
              key={`${activeTab.id}:${activeTab.revision ?? 0}`}
              content={activeTab.body}
              currentPath={currentPath}
              docKey={activeTab.id}
              onSave={handleSave}
              onOpenNote={openByTitle}
              onOutline={setOutline}
              onRemoteContent={handleRemoteContent}
            />
          ) : (
            <div className="empty-state">
              <div className="empty-state-icon">📝</div>
              <h3>开始记录你的想法</h3>
              <p>选择左侧一篇笔记开始编辑，或新建一篇</p>
              <p className="empty-state-hint">输入 / 使用块命令 · 输入 [[ 创建双向链接 · Ctrl+P 快速搜索</p>
              <div className="empty-state-actions">
                <button className="btn-primary" onClick={() => setPickerOpen(true)}>
                  <Plus size={15} /> 新建笔记
                </button>
              </div>
            </div>
          )
        ) : (
          <GraphView onOpenNote={openByPath} />
        )}
        </Suspense>
      </main>
      {docPanelOpen && (
        <BacklinksPanel
          outline={outline}
          reloadKey={reloadKey}
          collabOnline={collabOnline}
          collabConnected={collabConnected}
          onOpenCollab={() => setCollabOpen(true)}
          onClose={() => setDocPanelOpen(false)}
        />
      )}
      </div>
    </div>
  );
}
