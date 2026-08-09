import { useCallback, useEffect, useRef, useState } from "react";
import {
  StickyNote, FileText, Image as ImageIcon, Link2, ZoomIn, ZoomOut,
  Maximize, Trash2, Undo2, Redo2, BringToFront, SendToBack, ArrowUp, ArrowDown,
  Copy, ClipboardPaste, LayoutGrid,
} from "lucide-react";
import {
  CanvasData, CanvasNode, CanvasEdge, STICKY_COLORS, uid,
} from "../../utils/canvas";

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

interface Props {
  data: CanvasData;
  onChange: (d: CanvasData) => void;
}

const NODE_DEFS = {
  note: { w: 260, h: 140, label: "笔记卡片" },
  sticky: { w: 180, h: 120, label: "便签" },
  image: { w: 240, h: 160, label: "图片" },
  link: { w: 220, h: 80, label: "链接" },
  canvas: { w: 220, h: 120, label: "画布" },
};

export default function CanvasView({ data, onChange }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const undoStack = useRef<CanvasData[]>([]);
  const redoStack = useRef<CanvasData[]>([]);
  const clipboardRef = useRef<{ nodes: CanvasNode[]; edges: CanvasEdge[] } | null>(null);

  /** 提交变更：记录撤销栈 + 调用保存 */
  const commit = useCallback(
    (d: CanvasData) => {
      undoStack.current.push(JSON.parse(JSON.stringify(data)));
      if (undoStack.current.length > 50) undoStack.current.shift();
      redoStack.current = [];
      onChange(d);
    },
    [data, onChange]
  );

  const undo = useCallback(() => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    redoStack.current.push(JSON.parse(JSON.stringify(data)));
    onChange(prev);
  }, [data, onChange]);

  const redo = useCallback(() => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(JSON.parse(JSON.stringify(data)));
    onChange(next);
  }, [data, onChange]);
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, scale: 1 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragState, setDragState] = useState<{
    mode: "card" | "marquee" | "pan" | "link";
    startX: number;
    startY: number;
    nodeId?: string;
    fromNode?: string;
  } | null>(null);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [linkTarget, setLinkTarget] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");

  const toWorld = useCallback(
    (sx: number, sy: number) => ({
      x: (sx - viewport.x) / viewport.scale,
      y: (sy - viewport.y) / viewport.scale,
    }),
    [viewport]
  );

  const updateNode = (id: string, patch: Partial<CanvasNode>) => {
    commit({ ...data, nodes: data.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
  };

  const addNode = (type: CanvasNode["type"], x?: number, y?: number) => {
    const center = toWorld(stageRef.current!.clientWidth / 2, stageRef.current!.clientHeight / 2);
    const def = NODE_DEFS[type];
    const node: CanvasNode = {
      id: uid("n"),
      type,
      x: x ?? center.x - def.w / 2,
      y: y ?? center.y - def.h / 2,
      width: def.w,
      height: def.h,
      content:
        type === "sticky"
          ? "双击编辑"
          : type === "link"
            ? "https://example.com"
            : type === "image"
              ? "https://picsum.photos/240/160"
              : type === "canvas"
                ? "canvas/我的画布.canvas.json"
                : "双击编辑内容…",
      color: type === "sticky" ? STICKY_COLORS[Math.floor(Math.random() * STICKY_COLORS.length)] : undefined,
    };
    commit({ ...data, nodes: [...data.nodes, node] });
    setSelected(new Set([node.id]));
  };

  const fitView = () => {
    if (data.nodes.length === 0) {
      setViewport({ x: 40, y: 40, scale: 1 });
      return;
    }
    const xs = data.nodes.map((n) => n.x);
    const ys = data.nodes.map((n) => n.y);
    const maxX = Math.max(...xs.map((x, i) => x + data.nodes[i].width));
    const maxY = Math.max(...ys.map((y, i) => y + data.nodes[i].height));
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const sw = stageRef.current?.clientWidth ?? 800;
    const sh = stageRef.current?.clientHeight ?? 600;
    const scale = Math.min(1, Math.min(sw / (maxX - minX + 80), sh / (maxY - minY + 80)));
    setViewport({
      scale,
      x: 40 - minX * scale,
      y: 40 - minY * scale,
    });
  };

  // 键盘：Delete 删除、Esc 取消、Ctrl+Z/Y 撤销重做
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && !editingId) {
        const ids = [...selected];
        if (ids.length === 0) return;
        clipboardRef.current = {
          nodes: data.nodes.filter((n) => ids.includes(n.id)).map((n) => ({ ...n })),
          edges: data.edges.filter((ed) => ids.includes(ed.fromNode) && ids.includes(ed.toNode)).map((ed) => ({ ...ed })),
        };
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x" && !editingId) {
        const ids = [...selected];
        if (ids.length === 0) return;
        clipboardRef.current = {
          nodes: data.nodes.filter((n) => ids.includes(n.id)).map((n) => ({ ...n })),
          edges: data.edges.filter((ed) => ids.includes(ed.fromNode) && ids.includes(ed.toNode)).map((ed) => ({ ...ed })),
        };
        commit({
          ...data,
          nodes: data.nodes.filter((n) => !ids.includes(n.id)),
          edges: data.edges.filter((ed) => !ids.includes(ed.fromNode) && !ids.includes(ed.toNode)),
        });
        setSelected(new Set());
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v" && !editingId) {
        const clip = clipboardRef.current;
        if (!clip || clip.nodes.length === 0) return;
        const idMap = new Map<string, string>();
        const pastedNodes = clip.nodes.map((n) => {
          const id = uid("n");
          idMap.set(n.id, id);
          return { ...n, id, x: n.x + 30, y: n.y + 30 };
        });
        const pastedEdges = clip.edges
          .filter((ed) => idMap.has(ed.fromNode) && idMap.has(ed.toNode))
          .map((ed) => ({ ...ed, id: uid("e"), fromNode: idMap.get(ed.fromNode)!, toNode: idMap.get(ed.toNode)! }));
        commit({ ...data, nodes: [...data.nodes, ...pastedNodes], edges: [...data.edges, ...pastedEdges] });
        setSelected(new Set(pastedNodes.map((n) => n.id)));
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (editingId) return;
        const ids = [...selected];
        if (ids.length === 0) return;
        commit({
          ...data,
          nodes: data.nodes.filter((n) => !ids.includes(n.id)),
          edges: data.edges.filter((ed) => !ids.includes(ed.fromNode) && !ids.includes(ed.toNode)),
        });
        setSelected(new Set());
      } else if (e.key === "Escape") {
        setSelected(new Set());
        setEditingId(null);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selected, data, onChange, editingId, undo, redo]);

  // 鼠标事件
  const onMouseDown = (e: React.MouseEvent) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    // 中键 / 空格 → 平移
    if (e.button === 1) {
      setDragState({ mode: "pan", startX: sx, startY: sy });
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;

    // 卡片拖拽
    const target = (e.target as HTMLElement).closest("[data-node-id]") as HTMLElement | null;
    if (target) {
      const nodeId = target.dataset.nodeId!;
      const node = data.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      setSelected((s) => (e.shiftKey ? new Set([...s, nodeId]) : new Set([nodeId])));
      if ((e.target as HTMLElement).closest("[data-node-handle]")) {
        // 调整大小：简化，MVP 不做 resize handle
        return;
      }
      setDragState({ mode: "card", startX: sx, startY: sy, nodeId, fromNode: nodeId });
      return;
    }

    // 连线起点
    const linkHandle = (e.target as HTMLElement).closest("[data-link-handle]") as HTMLElement | null;
    if (linkHandle) {
      const nodeId = linkHandle.dataset.nodeId!;
      setDragState({ mode: "link", startX: sx, startY: sy, fromNode: nodeId });
      return;
    }

    // 空白 → 框选
    setSelected(new Set());
    setDragState({ mode: "marquee", startX: sx, startY: sy });
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const stage = stageRef.current;
    if (!stage || !dragState) return;
    const rect = stage.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (dragState.mode === "pan") {
      setViewport((v) => ({ ...v, x: v.x + (sx - dragState.startX), y: v.y + (sy - dragState.startY) }));
      setDragState({ ...dragState, startX: sx, startY: sy });
      return;
    }
    if (dragState.mode === "card" && dragState.nodeId) {
      const dx = (sx - dragState.startX) / viewport.scale;
      const dy = (sy - dragState.startY) / viewport.scale;
      const node = data.nodes.find((n) => n.id === dragState.nodeId);
      if (node) {
        updateNode(node.id, { x: node.x + dx, y: node.y + dy });
      }
      setDragState({ ...dragState, startX: sx, startY: sy });
      return;
    }
    if (dragState.mode === "link") {
      // 悬停检测目标卡片
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const target = el?.closest("[data-node-id]") as HTMLElement | null;
      setLinkTarget(target?.dataset.nodeId ?? null);
      return;
    }
    if (dragState.mode === "marquee") {
      const w = sx - dragState.startX;
      const h = sy - dragState.startY;
      setMarquee({
        x: Math.min(sx, dragState.startX),
        y: Math.min(sy, dragState.startY),
        w: Math.abs(w),
        h: Math.abs(h),
      });
      // 实时选中框内节点
      const mw1 = toWorld(dragState.startX, dragState.startY);
      const mw2 = toWorld(sx, sy);
      const minX = Math.min(mw1.x, mw2.x);
      const maxX = Math.max(mw1.x, mw2.x);
      const minY = Math.min(mw1.y, mw2.y);
      const maxY = Math.max(mw1.y, mw2.y);
      const hit = new Set(
        data.nodes
          .filter((n) => n.x < maxX && n.x + n.width > minX && n.y < maxY && n.y + n.height > minY)
          .map((n) => n.id)
      );
      setSelected(hit);
    }
  };

  const onMouseUp = () => {
    const stage = stageRef.current;
    if (!stage || !dragState) return;
    if (dragState.mode === "link") {
      if (dragState.fromNode && linkTarget && linkTarget !== dragState.fromNode) {
        const edge: CanvasEdge = {
          id: uid("e"),
          fromNode: dragState.fromNode,
          toNode: linkTarget,
        };
        commit({ ...data, edges: [...data.edges, edge] });
      }
      setLinkTarget(null);
    }
    setDragState(null);
    setMarquee(null);
  };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY > 0 ? 0.9 : 1.1;
    const newScale = Math.min(4, Math.max(0.1, viewport.scale * factor));
    // 以鼠标为中心缩放
    const wx = (sx - viewport.x) / viewport.scale;
    const wy = (sy - viewport.y) / viewport.scale;
    setViewport({
      scale: newScale,
      x: sx - wx * newScale,
      y: sy - wy * newScale,
    });
  };

  const startEdit = (node: CanvasNode) => {
    setEditingId(node.id);
    setEditText(node.content);
  };

  const commitEdit = () => {
    if (editingId) updateNode(editingId, { content: editText });
    setEditingId(null);
  };

  const zoomAt = (factor: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const cx = stage.clientWidth / 2;
    const cy = stage.clientHeight / 2;
    const newScale = Math.min(4, Math.max(0.1, viewport.scale * factor));
    const wx = (cx - viewport.x) / viewport.scale;
    const wy = (cy - viewport.y) / viewport.scale;
    setViewport({ scale: newScale, x: cx - wx * newScale, y: cy - wy * newScale });
  };

  const deleteSelected = () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    commit({
      ...data,
      nodes: data.nodes.filter((n) => !ids.includes(n.id)),
      edges: data.edges.filter((ed) => !ids.includes(ed.fromNode) && !ids.includes(ed.toNode)),
    });
    setSelected(new Set());
  };

  // 层级操作：置顶 / 置底 / 上移一层 / 下移一层
  const bringToFront = () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    const moved = data.nodes.filter((n) => ids.includes(n.id));
    const rest = data.nodes.filter((n) => !ids.includes(n.id));
    commit({ ...data, nodes: [...rest, ...moved] });
  };

  const sendToBack = () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    const moved = data.nodes.filter((n) => ids.includes(n.id));
    const rest = data.nodes.filter((n) => !ids.includes(n.id));
    commit({ ...data, nodes: [...moved, ...rest] });
  };

  const bringForward = () => {
    const ids = [...selected];
    if (ids.length !== 1) return;
    const idx = data.nodes.findIndex((n) => n.id === ids[0]);
    if (idx < 0 || idx >= data.nodes.length - 1) return;
    const arr = [...data.nodes];
    [arr[idx], arr[idx + 1]] = [arr[idx + 1], arr[idx]];
    commit({ ...data, nodes: arr });
  };

  const sendBackward = () => {
    const ids = [...selected];
    if (ids.length !== 1) return;
    const idx = data.nodes.findIndex((n) => n.id === ids[0]);
    if (idx <= 0) return;
    const arr = [...data.nodes];
    [arr[idx], arr[idx - 1]] = [arr[idx - 1], arr[idx]];
    commit({ ...data, nodes: arr });
  };

  const addImage = () => {
    const url = window.prompt("图片 URL：");
    if (url) {
      const center = toWorld(stageRef.current!.clientWidth / 2, stageRef.current!.clientHeight / 2);
      addNode("image", center.x - 120, center.y - 80);
      // 设置 URL
      const node = data.nodes[data.nodes.length - 1];
      if (node && node.type === "image") updateNode(node.id, { content: url });
    }
  };

  const addLinkCard = () => {
    const url = window.prompt("链接 URL：");
    if (url) {
      const center = toWorld(stageRef.current!.clientWidth / 2, stageRef.current!.clientHeight / 2);
      const node: CanvasNode = {
        id: uid("n"), type: "link",
        x: center.x - 110, y: center.y - 40,
        width: NODE_DEFS.link.w, height: NODE_DEFS.link.h,
        content: url,
      };
      commit({ ...data, nodes: [...data.nodes, node] });
      setSelected(new Set([node.id]));
    }
  };

  const nodeById = new Map(data.nodes.map((n) => [n.id, n]));

  return (
    <div className="canvas-view">
      <div className="canvas-toolbar">
        <button className="db-btn" onClick={() => addNode("note")}><FileText size={13} /> 笔记</button>
        <button className="db-btn" onClick={() => addNode("sticky")}><StickyNote size={13} /> 便签</button>
        <button className="db-btn" onClick={addImage}><ImageIcon size={13} /> 图片</button>
        <button className="db-btn" onClick={addLinkCard}><Link2 size={13} /> 链接</button>
        <button
          className="db-btn"
          onClick={() => {
            const path = window.prompt("嵌套画布路径（canvas/xxx.canvas.json）：", "canvas/我的画布.canvas.json");
            if (path) {
              const center = toWorld(stageRef.current!.clientWidth / 2, stageRef.current!.clientHeight / 2);
              const node: CanvasNode = {
                id: uid("n"), type: "canvas",
                x: center.x - 110, y: center.y - 60,
                width: NODE_DEFS.canvas.w, height: NODE_DEFS.canvas.h,
                content: path.trim(),
              };
              commit({ ...data, nodes: [...data.nodes, node] });
              setSelected(new Set([node.id]));
            }
          }}
          title="嵌套画布"
        >
          <LayoutGrid size={13} /> 画布
        </button>
        <span className="toolbar-sep" />
        <button className="db-btn" onClick={() => zoomAt(1.2)} title="放大"><ZoomIn size={13} /></button>
        <button className="db-btn" onClick={() => zoomAt(1 / 1.2)} title="缩小"><ZoomOut size={13} /></button>
        <button className="db-btn" onClick={fitView} title="缩放适应"><Maximize size={13} /></button>
        <span className="toolbar-sep" />
        <button className="db-btn" onClick={undo} title="撤销 (Ctrl+Z)" disabled={undoStack.current.length === 0}>
          <Undo2 size={13} /> 撤销
        </button>
        <button className="db-btn" onClick={redo} title="重做 (Ctrl+Shift+Z)" disabled={redoStack.current.length === 0}>
          <Redo2 size={13} /> 重做
        </button>
        <span className="toolbar-sep" />
        <button
          className="db-btn"
          onClick={() => {
            const ids = [...selected];
            if (ids.length === 0) return;
            clipboardRef.current = {
              nodes: data.nodes.filter((n) => ids.includes(n.id)).map((n) => ({ ...n })),
              edges: data.edges.filter((ed) => ids.includes(ed.fromNode) && ids.includes(ed.toNode)).map((ed) => ({ ...ed })),
            };
          }}
          disabled={selected.size === 0}
          title="复制 (Ctrl+C)"
        >
          <Copy size={13} /> 复制
        </button>
        <button
          className="db-btn"
          onClick={() => {
            const clip = clipboardRef.current;
            if (!clip || clip.nodes.length === 0) return;
            const idMap = new Map<string, string>();
            const pastedNodes = clip.nodes.map((n) => {
              const id = uid("n");
              idMap.set(n.id, id);
              return { ...n, id, x: n.x + 30, y: n.y + 30 };
            });
            const pastedEdges = clip.edges
              .filter((ed) => idMap.has(ed.fromNode) && idMap.has(ed.toNode))
              .map((ed) => ({ ...ed, id: uid("e"), fromNode: idMap.get(ed.fromNode)!, toNode: idMap.get(ed.toNode)! }));
            commit({ ...data, nodes: [...data.nodes, ...pastedNodes], edges: [...data.edges, ...pastedEdges] });
            setSelected(new Set(pastedNodes.map((n) => n.id)));
          }}
          disabled={!clipboardRef.current}
          title="粘贴 (Ctrl+V)"
        >
          <ClipboardPaste size={13} /> 粘贴
        </button>
        <span className="toolbar-sep" />
        <button className="db-btn" onClick={bringToFront} disabled={selected.size === 0} title="置顶">
          <BringToFront size={13} />
        </button>
        <button className="db-btn" onClick={bringForward} disabled={selected.size !== 1} title="上移一层">
          <ArrowUp size={13} />
        </button>
        <button className="db-btn" onClick={sendBackward} disabled={selected.size !== 1} title="下移一层">
          <ArrowDown size={13} />
        </button>
        <button className="db-btn" onClick={sendToBack} disabled={selected.size === 0} title="置底">
          <SendToBack size={13} />
        </button>
        <span className="toolbar-sep" />
        <button
          className="db-btn"
          onClick={deleteSelected}
          disabled={selected.size === 0}
          title="删除选中 (Delete)"
        >
          <Trash2 size={13} /> 删除
        </button>
        <span className="canvas-hint">滚轮缩放 · 拖拽空白平移 · 双击空白加便签 · 拖卡片边点连线</span>
        <span className="canvas-zoom">{Math.round(viewport.scale * 100)}%</span>
      </div>

      <div
        ref={stageRef}
        className="canvas-stage"
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onWheel={onWheel}
        onDoubleClick={(e) => {
          const rect = stageRef.current!.getBoundingClientRect();
          const w = toWorld(e.clientX - rect.left, e.clientY - rect.top);
          addNode("sticky", w.x - 90, w.y - 60);
        }}
      >
        <div
          className="canvas-world"
          style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`, transformOrigin: "0 0" }}
        >
          {/* 连线 */}
          <svg className="canvas-edges" style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible" }}>
            {data.edges.map((edge) => {
              const a = nodeById.get(edge.fromNode);
              const b = nodeById.get(edge.toNode);
              if (!a || !b) return null;
              const x1 = a.x + a.width / 2;
              const y1 = a.y + a.height / 2;
              const x2 = b.x + b.width / 2;
              const y2 = b.y + b.height / 2;
              const mx = (x1 + x2) / 2;
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={edge.color ?? (selected.has(edge.fromNode) || selected.has(edge.toNode) ? "#2f81f7" : "#9b9b96")}
                  strokeWidth={2}
                />
              );
            })}
            {dragState?.mode === "link" && (
              <line
                x1={(nodeById.get(dragState.fromNode!)?.x ?? 0) + 0}
                y1={(nodeById.get(dragState.fromNode!)?.y ?? 0) + 0}
                x2={0}
                y2={0}
                stroke="#2f81f7"
                strokeDasharray="4 3"
                strokeWidth={2}
              />
            )}
          </svg>

          {/* 卡片 */}
          {data.nodes.map((node) => (
            <div
              key={node.id}
              data-node-id={node.id}
              className={`canvas-node type-${node.type} ${selected.has(node.id) ? "selected" : ""} ${linkTarget === node.id && dragState?.mode === "link" ? "link-target" : ""}`}
              style={{
                left: node.x,
                top: node.y,
                width: node.width,
                height: node.height,
                background: node.type === "sticky" ? node.color : undefined,
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div
                className="canvas-link-handle"
                data-link-handle
                data-node-id={node.id}
                title="拖出连线"
                onMouseDown={(e) => e.stopPropagation()}
              />
              {node.type === "image" ? (
                node.content ? (
                  <img src={node.content} alt="" className="canvas-image" draggable={false} />
                ) : (
                  <div className="canvas-node-content">图片 URL 为空</div>
                )
              ) : node.type === "canvas" ? (
                <div
                  className="canvas-node-content canvas-embed-card"
                  onClick={(e) => {
                    e.stopPropagation();
                    window.dispatchEvent(new CustomEvent("fn-open-path", { detail: node.content }));
                  }}
                  title="双击打开嵌套画布"
                >
                  <LayoutGrid size={16} />
                  <span className="canvas-embed-name">{node.content}</span>
                </div>
              ) : editingId === node.id ? (
                <textarea
                  className="canvas-node-edit"
                  value={editText}
                  autoFocus
                  onChange={(e) => setEditText(e.target.value)}
                  onBlur={commitEdit}
                  onMouseDown={(e) => e.stopPropagation()}
                />
              ) : (
                <div
                  className={`canvas-node-content ${node.type === "link" ? "link" : ""}`}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    startEdit(node);
                  }}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    if (node.type === "link" && node.content.startsWith("http")) {
                      window.open(node.content, "_blank");
                    }
                  }}
                >
                  {node.content || "双击编辑"}
                </div>
              )}
            </div>
          ))}
        </div>

        {marquee && (
          <div
            className="canvas-marquee"
            style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
          />
        )}

        {/* 迷你地图 */}
        {data.nodes.length > 0 && (
          <div
            className="canvas-minimap"
            onClick={(e) => {
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              const MW = 150, MH = 100;
              const xs = data.nodes.map((n) => n.x);
              const ys = data.nodes.map((n) => n.y);
              const minX = Math.min(...xs);
              const minY = Math.min(...ys);
              const maxX = Math.max(...xs.map((x, i) => x + data.nodes[i].width));
              const maxY = Math.max(...ys.map((y, i) => y + data.nodes[i].height));
              const s = Math.min(MW / Math.max(1, maxX - minX), MH / Math.max(1, maxY - minY));
              const ox = (MW - (maxX - minX) * s) / 2;
              const oy = (MH - (maxY - minY) * s) / 2;
              const wx = minX + (e.clientX - rect.left - ox) / s;
              const wy = minY + (e.clientY - rect.top - oy) / s;
              const stage = stageRef.current!;
              setViewport({
                ...viewport,
                x: stage.clientWidth / 2 - wx * viewport.scale,
                y: stage.clientHeight / 2 - wy * viewport.scale,
              });
            }}
          >
            {(() => {
              const xs = data.nodes.map((n) => n.x);
              const ys = data.nodes.map((n) => n.y);
              const minX = Math.min(...xs);
              const minY = Math.min(...ys);
              const maxX = Math.max(...xs.map((x, i) => x + data.nodes[i].width));
              const maxY = Math.max(...ys.map((y, i) => y + data.nodes[i].height));
              const MW = 150, MH = 100;
              const s = Math.min(MW / Math.max(1, maxX - minX), MH / Math.max(1, maxY - minY));
              const ox = (MW - (maxX - minX) * s) / 2;
              const oy = (MH - (maxY - minY) * s) / 2;
              const stageW = stageRef.current?.clientWidth ?? 800;
              const stageH = stageRef.current?.clientHeight ?? 600;
              const vx = -viewport.x / viewport.scale;
              const vy = -viewport.y / viewport.scale;
              return (
                <>
                  {data.nodes.map((n) => (
                    <div
                      key={n.id}
                      className="minimap-node"
                      style={{
                        left: ox + (n.x - minX) * s,
                        top: oy + (n.y - minY) * s,
                        width: Math.max(2, n.width * s),
                        height: Math.max(2, n.height * s),
                      }}
                    />
                  ))}
                  <div
                    className="minimap-viewport"
                    style={{
                      left: ox + (vx - minX) * s,
                      top: oy + (vy - minY) * s,
                      width: Math.max(4, stageW / viewport.scale * s),
                      height: Math.max(3, stageH / viewport.scale * s),
                    }}
                  />
                </>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
