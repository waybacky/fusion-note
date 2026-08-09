import React, { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import { CollabClient, CursorInfo, getCollabConfig } from "../collab/client";
import {
  Bold, Italic, Strikethrough, Code, Heading1, Heading2, Heading3,
  List, ListOrdered, ListTodo, Quote, Code2, Minus, Table as TableIcon,
  Link as LinkIcon, Image as ImageIcon, Undo2, Redo2, PanelRightOpen, PanelRightClose, Highlighter,
} from "lucide-react";
import createExtensions from "../editor";
import { useUiStore } from "../store/ui";
import "./EditorExtras.css";

interface Props {
  content: string; // markdown body
  currentPath: string | null;
  onSave: (markdown: string, docKey?: string) => void | Promise<void>;
  onOpenNote: (title: string) => void;
  onOutline?: (headings: { level: number; text: string }[]) => void;
  onRemoteContent?: (content: string) => void;
  /** 首行标题变化时回调（实时同步文档名） */
  onTitleChange?: (title: string, docKey?: string) => void;
  /** 文档稳定标识（标签页 id，重命名不变）——用于判断是否真正切换了文档 */
  docKey?: string;
}

const ToolbarButton: React.FC<{
  onClick: () => void;
  active?: boolean;
  title: string;
  children: React.ReactNode;
}> = ({ onClick, active, title, children }) => (
  <button
    type="button"
    className={`toolbar-btn ${active ? "active" : ""}`}
    title={title}
    aria-label={title}
    aria-pressed={active}
    onMouseDown={(e) => e.preventDefault()}
    onClick={onClick}
  >
    {children}
  </button>
);

export default function Editor({ content, currentPath, onSave, onOutline, onRemoteContent, onTitleChange, docKey }: Props) {
  const docPanelOpen = useUiStore((s) => s.docPanelOpen);
  const saveTimer = useRef<number | null>(null);  const lastLoadedPath = useRef<string | null>(null);
  const lastLoadedKeyRef = useRef<string | null>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onOutlineRef = useRef(onOutline);
  onOutlineRef.current = onOutline;
  const onRemoteContentRef = useRef(onRemoteContent);
  onRemoteContentRef.current = onRemoteContent;
  const onTitleChangeRef = useRef(onTitleChange);
  onTitleChangeRef.current = onTitleChange;
  const titleTimer = useRef<number | undefined>(undefined);
  const currentTitleCacheRef = useRef<string>("");
  const dirtyRef = useRef(false);
  const currentPathRef = useRef<string | null>(null);
  currentPathRef.current = currentPath;
  const editorWrapRef = useRef<HTMLDivElement>(null);
  const [remoteCursors, setRemoteCursors] = useState<CursorInfo[]>([]);
  const [saveStatus, setSaveStatus] = useState<"saved" | "pending" | "saving" | "error">("saved");
  const [, updateToolbar] = useState(0);
  const pendingRef = useRef<{ markdown: string; key?: string; path: string | null; revision: number } | null>(null);
  const revisionRef = useRef(0);
  const inFlightRef = useRef<{ revision: number; promise: Promise<void> } | null>(null);
  const flushRef = useRef<() => Promise<void>>(() => Promise.resolve());

  flushRef.current = () => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const pending = pendingRef.current;
    if (!pending) return inFlightRef.current?.promise ?? Promise.resolve();
    if (inFlightRef.current?.revision === pending.revision) return inFlightRef.current.promise;
    setSaveStatus("saving");
    // Invoke synchronously: App captures the correct tab before navigation changes it.
    let result: void | Promise<void>;
    try {
      result = onSaveRef.current(pending.markdown, pending.key);
    } catch (error) {
      result = Promise.reject(error);
    }
    const promise = Promise.resolve(result).then(() => {
      if (pendingRef.current?.revision === pending.revision) {
        pendingRef.current = null;
        dirtyRef.current = false;
        setSaveStatus("saved");
      }
      const client = CollabClient.get();
      const cfg = getCollabConfig();
      if (client.connected && cfg.token && pending.path && client.canEdit && currentPathRef.current === pending.path) {
        client.pushContent(pending.path, pending.markdown);
      }
    }).catch((error) => {
      if (pendingRef.current?.revision === pending.revision) setSaveStatus("error");
      throw error;
    }).finally(() => {
      if (inFlightRef.current?.revision === pending.revision) inFlightRef.current = null;
    });
    inFlightRef.current = { revision: pending.revision, promise };
    return promise;
  };

  const editor = useEditor({
    // Tiptap creates the instance after React mounts. The initial instance can be
    // destroyed before our effects run when the editor is loaded lazily.
    immediatelyRender: false,
    extensions: createExtensions(),
    editorProps: {
      attributes: {
        class: "prose-editor",
        spellcheck: "true",
      },
      // 拖拽图片：文件由 Tauri drag-drop 处理；网页图片 URL 在此直接插入
      handleDrop: (view, event) => {
        const dt = event.dataTransfer;
        if (dt?.files && dt.files.length > 0) {
          return "__TAURI_INTERNALS__" in window; // Native files are imported below.
        }
        // 网页 / 其他应用 / 其他文档拖入的图片 URL
        const uri = dt?.getData("text/uri-list") || "";
        const url = uri.trim().split("\n")[0];
        // file:// 是本地文件（Tauri 已处理），避免重复插入
        if (url.startsWith("file://")) return true;
        if (url && (/^https?:\/\/.+\.(png|jpe?g|gif|webp|svg)(\?|#|$)/i.test(url) || url.startsWith("data:image/"))) {
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          const pos = at?.pos ?? view.state.selection.to;
          view.dispatch(
            view.state.tr.insert(pos, view.state.schema.nodes.image.create({ src: url, alt: "" }))
          );
          return true;
        }
        return false; // 其他（文本等）交给 ProseMirror 默认处理
      },
      handlePaste: (view, event) => {
        const images = Array.from(event.clipboardData?.items ?? [])
          .filter((item) => item.kind === "file" && item.type.startsWith("image/"));
        if (!images.length) return false;
        event.preventDefault();
        const key = lastLoadedKeyRef.current;
        for (const item of images) {
          const file = item.getAsFile();
          if (!file) continue;
          const reader = new FileReader();
          reader.onload = () => {
            if (lastLoadedKeyRef.current !== key || view.isDestroyed || typeof reader.result !== "string") return;
            view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.nodes.image.create({ src: reader.result, alt: file.name })));
          };
          reader.readAsDataURL(file);
        }
        return true;
      },
    },
    onSelectionUpdate: () => updateToolbar((value) => value + 1),
    onUpdate: ({ editor: ed }) => {
      updateToolbar((value) => value + 1);
      // 大纲
      const headings: { level: number; text: string }[] = [];
      ed.state.doc.forEach((node) => {
        if (node.type.name === "heading") {
          headings.push({ level: node.attrs.level, text: node.textContent });
        }
      });
      onOutlineRef.current?.(headings);

      // 首行 H1 实时同步文档名（debounce 300ms，输入时立即触发）
      const first = ed.state.doc.firstChild;
      const titleText = first && first.type.name === "heading" ? first.textContent.trim() : "";
      if (titleText && titleText !== currentTitleCacheRef.current) {
        currentTitleCacheRef.current = titleText;
        if (titleTimer.current) window.clearTimeout(titleTimer.current);
        const key = lastLoadedKeyRef.current ?? undefined;
        titleTimer.current = window.setTimeout(() => {
          onTitleChangeRef.current?.(titleText, key);
        }, 300);
      }

      dirtyRef.current = true;
      setSaveStatus("pending");
      pendingRef.current = {
        markdown: (ed as any).storage.markdown.getMarkdown() as string,
        key: lastLoadedKeyRef.current ?? docKey,
        path: lastLoadedPath.current,
        revision: ++revisionRef.current,
      };
      // 防抖保存 + 协作推送
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        void flushRef.current().catch(() => undefined);
      }, 800);
    },
  });

  // 切换笔记时加载内容（以文档稳定标识 docKey 判断；重命名不改名时不会重载）
  useEffect(() => {
    if (!editor || editor.isDestroyed || !currentPath) return;
    if (lastLoadedKeyRef.current === (docKey ?? currentPath)) {
      lastLoadedPath.current = currentPath;
      return;
    }
    void flushRef.current().catch(() => undefined);
    lastLoadedKeyRef.current = docKey ?? currentPath;
    lastLoadedPath.current = currentPath;
    editor.commands.setContent(content || "", { emitUpdate: false });
    editor.commands.focus("start");
  }, [currentPath, content, editor, docKey]);

  // App may await all promises before closing a tab or restoring a version.
  useEffect(() => {
    const handler = (e: Event) => {
      const promise = flushRef.current();
      const promises = (e as CustomEvent<{ promises?: Promise<void>[] }>).detail?.promises;
      if (promises) promises.push(promise);
      else void promise.catch(() => undefined);
    };
    const onBlur = () => { void flushRef.current().catch(() => undefined); };
    const onSaveKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        onBlur();
      }
    };
    window.addEventListener("fn-flush-editor", handler);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onSaveKey);
    return () => {
      window.removeEventListener("fn-flush-editor", handler);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onSaveKey);
      if (titleTimer.current) window.clearTimeout(titleTimer.current);
      void flushRef.current().catch(() => undefined);
    };
  }, []);

  // 监听插件插入文本事件
  useEffect(() => {
    const handler = (e: Event) => {
      const text = (e as CustomEvent).detail;
      if (typeof text === "string") {
        editor?.chain().focus().insertContent(text).run();
      }
    };
    window.addEventListener("fn-insert-text", handler);
    return () => window.removeEventListener("fn-insert-text", handler);
  }, [editor]);

  // 插入块模板：列出模板供选择，渲染后插入光标处
  useEffect(() => {
    const handler = async () => {
      try {
        const { api } = await import("../api");
        const { renderTemplate, readClipboardText } = await import("../utils/template");
        const templates = await api.templatesList();
        if (templates.length === 0) {
          window.alert("暂无模板，请在库的 templates/ 文件夹添加 .md 模板");
          return;
        }
        const input = window.prompt(
          "选择要插入的模板：\n" + templates.join("\n"),
          templates[0]
        );
        if (!input || !input.trim()) return;
        const tpl = await api.templateRead(input.trim());
        const clipboardText = await readClipboardText();
        const rendered = renderTemplate(tpl, {}, clipboardText);
        editor?.chain().focus().insertContent(rendered).run();
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("fn-insert-template", handler);
    return () => window.removeEventListener("fn-insert-template", handler);
  }, [editor]);

  // 协作：连接服务器、接收远程更新、广播光标
  useEffect(() => {
    if (!editor || !currentPath) return;
    const client = CollabClient.get();
    const cfg = getCollabConfig();
    const isNote = !currentPath.endsWith(".json");
    if (!cfg.token || !isNote) return;

    client.connect(currentPath);

    const off = client.on((e) => {
      if (e.type === "doc-init" && e.data?.content && !dirtyRef.current) {
        const md = e.data.content as string;
        editor.commands.setContent(md, { emitUpdate: false });
        onRemoteContentRef.current?.(md);
      }
      if (e.type === "remote-update" && e.data?.path === currentPath) {
        if (dirtyRef.current) return; // 本地有未推送修改 → 忽略远程（下次推送覆盖）
        const md = e.data.content as string;
        const local = (editor as any).storage.markdown.getMarkdown() as string;
        if (md !== local) {
          editor.commands.setContent(md, { emitUpdate: false });
          onRemoteContentRef.current?.(md);
        }
      }
      if (e.type === "cursor") {
        const c = e.data as CursorInfo;
        setRemoteCursors((prev) => [...prev.filter((x) => x.username !== c.username), c]);
      }
      if (e.type === "presence") {
        const users = e.data as string[];
        setRemoteCursors((prev) =>
          prev.filter((c) => c.username === client.username || users.includes(c.username))
        );
      }
    });

    const pushCursor = () => {
      if (!dirtyRef.current) return;
      const { from, to } = editor.state.selection;
      client.pushCursor(from, to);
    };
    editor.on("selectionUpdate", pushCursor);
    editor.on("transaction", pushCursor);

    const tick = window.setInterval(() => {
      if (remoteCursors.length > 0) setRemoteCursors((prev) => [...prev]);
    }, 400);

    return () => {
      off();
      editor.off("selectionUpdate", pushCursor);
      editor.off("transaction", pushCursor);
      window.clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, currentPath]);

  // 拖拽图片到编辑器 → 自动导入并在拖放位置插入
  // 支持两种来源：① 桌面/资源管理器拖入的文件（Tauri 路径）；② 网页/其他文档拖入的图片 URL（DOM drop）
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const webview = getCurrentWebview();
        unlisten = await webview.onDragDropEvent(async (event) => {
          if (event.payload.type !== "drop") return;
          const paths = event.payload.paths as string[];
          const pos = (event.payload as { position?: { x: number; y: number } }).position;
          const key = lastLoadedKeyRef.current;
          const scale = window.devicePixelRatio || 1;
          const point = pos ? { left: pos.x / scale, top: pos.y / scale } : null;
          if (point && editor) {
            const rect = editor.view.dom.getBoundingClientRect();
            if (point.left < rect.left || point.left > rect.right || point.top < rect.top || point.top > rect.bottom) return;
          }
          const { api } = await import("../api");
          for (const p of paths) {
            if (!/\.(png|jpe?g|gif|webp|svg)$/i.test(p)) continue;
            try {
              const r = await api.fileImport(p, "image");
              if (!editor || editor.isDestroyed || lastLoadedKeyRef.current !== key) continue;
              // 计算拖放位置：窗口坐标 → 编辑器内坐标 → 文档位置
              let insertPos: number | null = null;
              if (point) {
                const at = editor.view.posAtCoords(point);
                if (at) insertPos = at.pos;
              }
              const chain = editor.chain();
              if (insertPos !== null) {
                chain.insertContentAt(insertPos, { type: "image", attrs: { src: r.dataUrl, alt: r.path } });
              } else {
                chain.focus("end").setImage({ src: r.dataUrl, alt: r.path });
              }
              chain.run();
            } catch {
              /* 单个文件失败跳过 */
            }
          }
        });
      } catch {
        /* 非 Tauri 环境忽略 */
      }
    })();
    return () => {
      unlisten?.();
    };
  }, [editor]);

  // 嵌入媒体（视频/网页）
  useEffect(() => {
    const handler = (e: Event) => {
      const type = (e as CustomEvent).detail as string;
      const url = window.prompt(type === "video" ? "视频 URL（支持 YouTube / Bilibili）：" : "网页 URL：");
      if (!url || !url.trim()) return;
      editor
        ?.chain()
        .focus()
        .insertContent({ type: "embed", attrs: { type, url: url.trim() } })
        .run();
    };
    window.addEventListener("fn-insert-embed", handler);
    return () => window.removeEventListener("fn-insert-embed", handler);
  }, [editor]);

  // 嵌入数据库：列出数据库文件供选择
  useEffect(() => {
    const handler = async () => {
      try {
        const { api } = await import("../api");
        const tree = await api.vaultTree();
        const paths: string[] = [];
        const walk = (nodes: { path: string; kind: string; children?: any[] }[]) => {
          nodes.forEach((n) => {
            if (n.kind === "file" && n.path.startsWith("databases/") && n.path.endsWith(".json")) {
              paths.push(n.path);
            }
            if (n.children) walk(n.children);
          });
        };
        walk(tree);
        if (paths.length === 0) {
          window.alert("暂无数据库，请先在命令面板中新建数据库");
          return;
        }
        const input = window.prompt("输入数据库路径（建议从下方列表选择）：\n" + paths.join("\n"), paths[0]);
        if (!input || !input.trim()) return;
        editor?.chain().focus().insertContent({
          type: "databaseEmbed",
          attrs: { path: input.trim() },
        }).run();
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("fn-insert-database", handler);
    return () => window.removeEventListener("fn-insert-database", handler);
  }, [editor]);

  // 切换文档时重置标题缓存（避免旧缓存干扰新文档的首行匹配）
  useEffect(() => {
    currentTitleCacheRef.current = "";
    if (titleTimer.current) window.clearTimeout(titleTimer.current);
  }, [currentPath]);

  // 内容加载/切换文档时提取大纲（打开即有，无需先编辑触发 onUpdate）
  useEffect(() => {
    if (!editor) return;
    const extract = () => {
      const headings: { level: number; text: string }[] = [];
      editor.state.doc.forEach((node) => {
        if (node.type.name === "heading") {
          headings.push({ level: node.attrs.level, text: node.textContent });
        }
      });
      onOutlineRef.current?.(headings);
    };
    extract();
    const t = window.setTimeout(extract, 80); // 等待渲染完成再取一次
    return () => window.clearTimeout(t);
  }, [editor, currentPath]);

  // 监听大纲点击：滚动到对应标题
  useEffect(() => {
    const handler = (e: Event) => {
      const text = (e as CustomEvent).detail;
      if (typeof text !== "string" || !text) return;
      const container = document.querySelector(".editor-scroll");
      const headings = container?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [];
      const norm = (s: string) => s.trim().replace(/\s+/g, " ");
      for (const h of headings) {
        if (norm(h.textContent ?? "") === norm(text)) {
          const top =
            h.getBoundingClientRect().top -
            (container?.getBoundingClientRect().top ?? 0) +
            (container?.scrollTop ?? 0) -
            12;
          container?.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
          break;
        }
      }
    };
    window.addEventListener("fn-scroll-to-heading", handler);
    return () => window.removeEventListener("fn-scroll-to-heading", handler);
  }, []);

  if (!editor || editor.isDestroyed) return null;

  const addImage = async () => {
    if (!("__TAURI_INTERNALS__" in window)) {
      const url = window.prompt("图片 URL（https://…）：");
      if (url && /^(https?:\/\/|data:image\/)/i.test(url.trim())) editor.chain().focus().setImage({ src: url.trim() }).run();
      return;
    }
    const key = lastLoadedKeyRef.current;
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
      multiple: false,
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] }],
      });
      if (typeof selected === "string") {
        const { api } = await import("../api");
        const imported = await api.fileImport(selected, "image");
        if (!editor.isDestroyed && lastLoadedKeyRef.current === key) {
          editor.chain().focus().setImage({ src: imported.dataUrl, alt: imported.path }).run();
        }
      }
    } catch {
      window.alert("导入图片失败");
    }
  };

  const addLink = () => {
    const url = window.prompt("链接 URL（清空可移除链接）：", editor.getAttributes("link").href ?? "");
    if (url === null) return;
    if (!url.trim()) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else if (/^(https?:\/\/|mailto:|tel:)/i.test(url.trim())) editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
    else window.alert("请输入 http、https、mailto 或 tel 链接");
  };

  const insertTable = () =>
    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();

  return (
    <div className="editor-wrap">
      <div className="toolbar">
        <ToolbarButton title="撤销 (Ctrl+Z)" onClick={() => editor.chain().focus().undo().run()}>
          <Undo2 size={16} />
        </ToolbarButton>
        <ToolbarButton title="重做 (Ctrl+Shift+Z)" onClick={() => editor.chain().focus().redo().run()}>
          <Redo2 size={16} />
        </ToolbarButton>
        <span className="toolbar-sep" />
        <ToolbarButton title="加粗 (Ctrl+B)" active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold size={16} />
        </ToolbarButton>
        <ToolbarButton title="斜体 (Ctrl+I)" active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic size={16} />
        </ToolbarButton>
        <ToolbarButton title="删除线" active={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}>
          <Strikethrough size={16} />
        </ToolbarButton>
        <ToolbarButton title="行内代码" active={editor.isActive("code")} onClick={() => editor.chain().focus().toggleCode().run()}>
          <Code size={16} />
        </ToolbarButton>
        <ToolbarButton title="高亮" active={editor.isActive("highlight")} onClick={() => editor.chain().focus().toggleHighlight().run()}>
          <Highlighter size={16} />
        </ToolbarButton>
        <span className="toolbar-sep" />
        <ToolbarButton title="标题 1 (Ctrl+Shift+1)" active={editor.isActive("heading", { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>
          <Heading1 size={16} />
        </ToolbarButton>
        <ToolbarButton title="标题 2 (Ctrl+Shift+2)" active={editor.isActive("heading", { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
          <Heading2 size={16} />
        </ToolbarButton>
        <ToolbarButton title="标题 3 (Ctrl+Shift+3)" active={editor.isActive("heading", { level: 3 })} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>
          <Heading3 size={16} />
        </ToolbarButton>
        <span className="toolbar-sep" />
        <ToolbarButton title="无序列表" active={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}>
          <List size={16} />
        </ToolbarButton>
        <ToolbarButton title="有序列表" active={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
          <ListOrdered size={16} />
        </ToolbarButton>
        <ToolbarButton title="任务列表" active={editor.isActive("taskList")} onClick={() => editor.chain().focus().toggleTaskList().run()}>
          <ListTodo size={16} />
        </ToolbarButton>
        <ToolbarButton title="引用块" active={editor.isActive("blockquote")} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
          <Quote size={16} />
        </ToolbarButton>
        <ToolbarButton title="代码块" active={editor.isActive("codeBlock")} onClick={() => editor.chain().focus().toggleCodeBlock().run()}>
          <Code2 size={16} />
        </ToolbarButton>
        <ToolbarButton title="表格" onClick={insertTable}>
          <TableIcon size={16} />
        </ToolbarButton>
        <ToolbarButton title="分割线" onClick={() => editor.chain().focus().setHorizontalRule().run()}>
          <Minus size={16} />
        </ToolbarButton>
        <span className="toolbar-sep" />
        <ToolbarButton title="链接" active={editor.isActive("link")} onClick={addLink}>
          <LinkIcon size={16} />
        </ToolbarButton>
        <ToolbarButton title="图片" onClick={addImage}>
          <ImageIcon size={16} />
        </ToolbarButton>
      </div>
      {editor.isActive("table") && (
        <div className="table-actions" role="toolbar" aria-label="表格操作">
          {[
            ["在上方插入行", () => editor.chain().focus().addRowBefore().run()],
            ["在下方插入行", () => editor.chain().focus().addRowAfter().run()],
            ["在左侧插入列", () => editor.chain().focus().addColumnBefore().run()],
            ["在右侧插入列", () => editor.chain().focus().addColumnAfter().run()],
            ["删除行", () => editor.chain().focus().deleteRow().run()],
            ["删除列", () => editor.chain().focus().deleteColumn().run()],
            ["合并 / 拆分单元格", () => editor.chain().focus().mergeOrSplit().run()],
            ["切换表头", () => editor.chain().focus().toggleHeaderRow().run()],
            ["删除表格", () => editor.chain().focus().deleteTable().run()],
          ].map(([label, action]) => (
            <button key={String(label)} type="button" onMouseDown={(e) => e.preventDefault()} onClick={action as () => void}>{String(label)}</button>
          ))}
        </div>
      )}
      <div className="editor-scroll" ref={editorWrapRef}>
        <EditorContent editor={editor} />
        {remoteCursors.map((c) => {
          if (!editor || !editorWrapRef.current) return null;
          const maxPos = editor.state.doc.content.size;
          const pos = Math.max(0, Math.min(c.from, maxPos));
          const coords = editor.view.coordsAtPos(pos);
          const rect = editorWrapRef.current.getBoundingClientRect();
          const hue = [...c.username].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 360;
          return (
            <div
              key={c.username}
              className="remote-cursor"
              style={{
                left: coords.left - rect.left,
                top: coords.top - rect.top,
                borderLeftColor: `hsl(${hue} 80% 55%)`,
              }}
              title={c.username}
            >
              <span
                className="remote-cursor-label"
                style={{ background: `hsl(${hue} 80% 55%)` }}
              >
                {c.username}
              </span>
            </div>
          );
        })}
      </div>
      <div className="editor-save-status" role="status" aria-live="polite">
        {saveStatus === "saved" ? "已保存" : saveStatus === "pending" ? "有未保存的更改" : saveStatus === "saving" ? "正在保存…" : "保存失败，更改仍保留在编辑器"}
        {saveStatus === "error" && <button type="button" onClick={() => { void flushRef.current().catch(() => undefined); }}>重试保存</button>}
      </div>
      {currentPath && (
        <button
          className="doc-panel-btn"
          onClick={() => useUiStore.getState().toggleDocPanel()}
          title={docPanelOpen ? "收起文档面板" : "展开文档面板（链接 / 大纲 / 在线 / 评论 / 相关）"}
          aria-label={docPanelOpen ? "收起文档面板" : "展开文档面板"}
          aria-expanded={docPanelOpen}
        >
          {docPanelOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
        </button>
      )}
    </div>
  );
}
