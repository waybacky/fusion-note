import { create } from "zustand";

type Theme = "light" | "dark";

export interface PluginCommandItem {
  id: string;
  title: string;
  action: string;
  text?: string;
  /** 沙箱插件目录（action === "sandbox" 时执行 Worker 命令） */
  dir?: string;
}

interface UiState {
  theme: Theme;
  sidebarWidth: number;
  rightPanelOpen: boolean;
  /** 侧边栏是否收起 */
  sidebarCollapsed: boolean;
  /** 文档展开面板（文档右缘按钮 → 整界面向右扩展） */
  docPanelOpen: boolean;
  commandPaletteOpen: boolean;
  pluginCommands: PluginCommandItem[];
  toggleTheme: () => void;
  setTheme: (t: Theme) => void;
  setSidebarWidth: (w: number) => void;
  toggleSidebar: () => void;
  setRightPanelOpen: (open: boolean) => void;
  setDocPanelOpen: (open: boolean) => void;
  toggleDocPanel: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setPluginCommands: (cmds: PluginCommandItem[]) => void;
}

const savedTheme = (localStorage.getItem("fn-theme") as Theme) || "light";
const savedSidebarCollapsed = localStorage.getItem("fn-sidebar-collapsed") === "1";

export const useUiStore = create<UiState>((set, get) => ({
  theme: savedTheme,
  sidebarWidth: 260,
  rightPanelOpen: false,
  sidebarCollapsed: savedSidebarCollapsed,
  docPanelOpen: false,
  commandPaletteOpen: false,
  pluginCommands: [],

  toggleTheme() {
    const next = get().theme === "light" ? "dark" : "light";
    localStorage.setItem("fn-theme", next);
    document.documentElement.dataset.theme = next;
    set({ theme: next });
  },

  setTheme(t) {
    localStorage.setItem("fn-theme", t);
    document.documentElement.dataset.theme = t;
    set({ theme: t });
  },

  setSidebarWidth(w) {
    set({ sidebarWidth: Math.min(480, Math.max(180, w)) });
  },

  toggleSidebar() {
    const next = !get().sidebarCollapsed;
    localStorage.setItem("fn-sidebar-collapsed", next ? "1" : "0");
    set({ sidebarCollapsed: next });
  },

  setRightPanelOpen(open) {
    set({ rightPanelOpen: open });
  },

  setDocPanelOpen(open) {
    set({ docPanelOpen: open });
  },

  toggleDocPanel() {
    set((s) => ({ docPanelOpen: !s.docPanelOpen }));
  },

  setCommandPaletteOpen(open) {
    set({ commandPaletteOpen: open });
  },

  setPluginCommands(cmds) {
    set({ pluginCommands: cmds });
  },
}));

// 初始化主题
document.documentElement.dataset.theme = savedTheme;
