/** 全局命令快捷键系统：默认绑定 + 用户自定义（localStorage） */

export interface GlobalCommand {
  id: string;
  title: string;
  group: string;
  default: string;
  emit: () => void;
}

export const GLOBAL_COMMANDS: GlobalCommand[] = [
  { id: "command-palette", title: "打开命令面板", group: "通用", default: "Ctrl+Shift+P", emit: () => window.dispatchEvent(new CustomEvent("fn-command-palette")) },
  { id: "focus-search", title: "聚焦搜索", group: "通用", default: "Ctrl+P", emit: () => window.dispatchEvent(new CustomEvent("fn-focus-search")) },
  { id: "new-note", title: "新建笔记", group: "笔记", default: "Ctrl+N", emit: () => window.dispatchEvent(new CustomEvent("fn-new-note")) },
  { id: "daily-note", title: "每日笔记", group: "笔记", default: "Ctrl+Alt+D", emit: () => window.dispatchEvent(new CustomEvent("fn-new-note", { detail: { daily: true } })) },
  { id: "view-editor", title: "切换到编辑器视图", group: "视图", default: "Ctrl+Shift+E", emit: () => window.dispatchEvent(new CustomEvent("fn-switch-view", { detail: "editor" })) },
  { id: "view-graph", title: "切换到图谱视图", group: "视图", default: "Ctrl+Shift+G", emit: () => window.dispatchEvent(new CustomEvent("fn-switch-view", { detail: "graph" })) },
  { id: "toggle-theme", title: "切换主题", group: "外观", default: "", emit: () => window.dispatchEvent(new CustomEvent("fn-toggle-theme")) },
  { id: "focus-mode", title: "专注模式", group: "视图", default: "Ctrl+Shift+F", emit: () => window.dispatchEvent(new CustomEvent("fn-focus-mode")) },
  { id: "new-database", title: "新建数据库", group: "笔记", default: "", emit: () => window.dispatchEvent(new CustomEvent("fn-create-database")) },
  { id: "new-canvas", title: "新建画布", group: "笔记", default: "", emit: () => window.dispatchEvent(new CustomEvent("fn-create-canvas")) },
];

const KEY = "fn-shortcuts";

export function getShortcut(id: string): string {
  try {
    const map = JSON.parse(localStorage.getItem(KEY) || "{}") as Record<string, string>;
    return map[id] ?? GLOBAL_COMMANDS.find((c) => c.id === id)?.default ?? "";
  } catch {
    return "";
  }
}

export function setShortcut(id: string, combo: string) {
  try {
    const map = JSON.parse(localStorage.getItem(KEY) || "{}") as Record<string, string>;
    if (combo) map[id] = combo;
    else delete map[id];
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

/** 把键盘事件解析为组合键字符串（如 "Ctrl+Shift+P"） */
export function parseEventCombo(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(key);
  return parts.join("+");
}

/** 构建 id → 组合键 的查找表（含默认值） */
export function buildShortcutMap(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const custom = JSON.parse(localStorage.getItem(KEY) || "{}") as Record<string, string>;
    for (const c of GLOBAL_COMMANDS) {
      map.set(c.id, custom[c.id] ?? c.default);
    }
  } catch {
    for (const c of GLOBAL_COMMANDS) map.set(c.id, c.default);
  }
  return map;
}
