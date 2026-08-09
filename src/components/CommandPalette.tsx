import { useEffect, useMemo, useRef, useState } from "react";
import {
  FilePlus2, Search, Moon, Sun, Share2, FileText, CalendarDays, Trash2,
  PanelRightOpen, PanelRightClose, Command, Table2, LayoutGrid, Puzzle, Cloud, Users, Keyboard, Settings2,
} from "lucide-react";
import { useUiStore } from "../store/ui";

interface Cmd {
  id: string;
  title: string;
  group: string;
  keywords?: string;
  icon: React.ReactNode;
  run: () => void;
}

export default function CommandPalette() {
  const ui = useUiStore();
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const commands: Cmd[] = useMemo(
    () => [
      {
        id: "new-note",
        title: "新建笔记…",
        group: "笔记",
        keywords: "create note new",
        icon: <FilePlus2 size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-new-note"));
        },
      },
      {
        id: "insert-template",
        title: "插入块模板…",
        group: "笔记",
        keywords: "template 模板 insert 插入",
        icon: <FileText size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-insert-template"));
        },
      },
      {
        id: "new-canvas",
        title: "新建画布",
        group: "笔记",
        keywords: "canvas board 画布 白板",
        icon: <LayoutGrid size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-create-canvas"));
        },
      },
      {
        id: "new-database",
        title: "新建数据库",
        group: "笔记",
        keywords: "database table 数据库 表格",
        icon: <Table2 size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-create-database"));
        },
      },
      {
        id: "daily-note",
        title: "每日笔记（今日）",
        group: "笔记",
        keywords: "daily journal 日记",
        icon: <CalendarDays size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-new-note", { detail: { daily: true } }));
        },
      },
      {
        id: "open-trash",
        title: "打开回收站",
        group: "笔记",
        keywords: "trash restore delete 回收站 恢复",
        icon: <Trash2 size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-open-trash"));
        },
      },
      {
        id: "focus-search",
        title: "搜索笔记",
        group: "导航",
        keywords: "search find 搜索",
        icon: <Search size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          document.querySelector<HTMLInputElement>(".sidebar-search input")?.focus();
        },
      },
      {
        id: "view-editor",
        title: "切换到编辑器视图",
        group: "视图",
        keywords: "editor edit 编辑",
        icon: <FileText size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-switch-view", { detail: "editor" }));
        },
      },
      {
        id: "view-graph",
        title: "切换到知识图谱视图",
        group: "视图",
        keywords: "graph 图谱",
        icon: <Share2 size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-switch-view", { detail: "graph" }));
        },
      },
      {
        id: "open-shortcut-settings",
        title: "快捷键自定义…",
        group: "设置",
        keywords: "shortcut hotkey 快捷键 自定义",
        icon: <Settings2 size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-open-shortcut-settings"));
        },
      },
      {
        id: "open-shortcuts",
        title: "快捷键参考…",
        group: "设置",
        keywords: "shortcut hotkey 快捷键",
        icon: <Keyboard size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-open-shortcuts"));
        },
      },
      {
        id: "open-collab",
        title: "协作设置…",
        group: "设置",
        keywords: "collab collaborate 协作 在线 多人",
        icon: <Users size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-open-collab"));
        },
      },
      {
        id: "open-sync",
        title: "云同步设置…",
        group: "设置",
        keywords: "sync webdav 同步 云",
        icon: <Cloud size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          window.dispatchEvent(new CustomEvent("fn-open-sync"));
        },
      },
      {
        id: "toggle-theme",
        title: "切换主题",
        group: "外观",
        keywords: "theme dark light 主题 暗色 亮色",
        icon: ui.theme === "light" ? <Moon size={15} /> : <Sun size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          ui.toggleTheme();
        },
      },
      {
        id: "toggle-panel",
        title: ui.docPanelOpen ? "收起文档面板" : "展开文档面板",
        group: "视图",
        keywords: "panel sidebar 面板 文档",
        icon: ui.docPanelOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />,
        run: () => {
          ui.setCommandPaletteOpen(false);
          ui.toggleDocPanel();
        },
      },
    ],
    [ui]
  );

  const pluginCmds: Cmd[] = useUiStore((s) => s.pluginCommands).map((c) => ({
    id: c.id,
    title: c.title,
    group: "插件",
    keywords: "plugin 插件",
    icon: <Puzzle size={15} />,
    run: () => {
      ui.setCommandPaletteOpen(false);
      if (c.action === "open_url" && c.text) {
        window.open(c.text, "_blank");
      } else if (c.action === "insert_text") {
        window.dispatchEvent(new CustomEvent("fn-insert-text", { detail: c.text ?? "" }));
      } else if (c.action === "run_search") {
        document.querySelector<HTMLInputElement>(".sidebar-search input")?.focus();
      } else if (c.action === "sandbox" && c.dir) {
        // 沙箱命令：由 PluginManager 里的 Worker 执行
        const { id } = c;
        const cmdId = id.slice(id.indexOf(":") + 1);
        window.dispatchEvent(
          new CustomEvent("fn-plugin-sandbox-run", { detail: { dir: c.dir, commandId: cmdId } })
        );
      }
    },
  }));

  const visible = useMemo(() => {
    const all = [...commands, ...pluginCmds];
    const q = filter.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q) ||
        (c.keywords ?? "").toLowerCase().includes(q)
    );
  }, [filter, commands, pluginCmds]);

  useEffect(() => {
    if (ui.commandPaletteOpen) {
      setFilter("");
      setSelected(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [ui.commandPaletteOpen]);

  useEffect(() => setSelected(0), [filter]);

  if (!ui.commandPaletteOpen) return null;

  const groups = useMemo(() => {
    const map = new Map<string, Cmd[]>();
    visible.forEach((c) => {
      map.set(c.group, [...(map.get(c.group) ?? []), c]);
    });
    return [...map.entries()];
  }, [visible]);

  return (
    <div
      className="cmd-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && ui.setCommandPaletteOpen(false)}
    >
      <div className="cmd-palette">
        <div className="cmd-input-wrap">
          <Command size={15} className="cmd-icon" />
          <input
            ref={inputRef}
            className="cmd-input"
            placeholder="输入命令…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelected((s) => (s + 1) % visible.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelected((s) => (s - 1 + visible.length) % visible.length);
              } else if (e.key === "Enter") {
                const c = visible[selected];
                if (c) c.run();
              } else if (e.key === "Escape") {
                ui.setCommandPaletteOpen(false);
              }
            }}
          />
        </div>
        <div className="cmd-list">
          {visible.length === 0 && <div className="cmd-empty">无匹配命令</div>}
          {groups.map(([group, cmds]) => (
            <div key={group} className="cmd-group">
              <div className="cmd-group-title">{group}</div>
              {cmds.map((c) => {
                const globalIndex = visible.indexOf(c);
                return (
                  <div
                    key={c.id}
                    className={`cmd-item ${globalIndex === selected ? "selected" : ""}`}
                    onMouseEnter={() => setSelected(globalIndex)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      c.run();
                    }}
                  >
                    {c.icon}
                    <span>{c.title}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
