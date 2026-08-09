import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Node as PMNode } from "@tiptap/pm/model";
import { EditorView } from "@tiptap/pm/view";

export const DragHandleKey = new PluginKey("dragHandle");

interface BlockInfo {
  start: number;
  size: number;
  node: PMNode;
}

/** 收集顶层块（doc 直接子节点） */
function collectBlocks(view: EditorView): BlockInfo[] {
  const blocks: BlockInfo[] = [];
  view.state.doc.forEach((node, offset) => {
    blocks.push({ start: offset, size: node.nodeSize, node });
  });
  return blocks;
}

/** 移动块：把 fromStart 处的块移动到 targetStart 前/后 */
function moveBlock(view: EditorView, fromStart: number, targetStart: number) {
  const { state, dispatch } = view;
  const blocks = collectBlocks(view);
  const from = blocks.find((b) => b.start === fromStart);
  const target = blocks.find((b) => b.start === targetStart);
  if (!from || !target || from === target) return;
  const { tr } = state;
  tr.delete(from.start, from.start + from.size);
  // 删除后目标位置可能前移
  const mappedTarget = tr.mapping.map(target.start);
  const insertPos = mappedTarget > from.start ? mappedTarget : mappedTarget;
  tr.insert(insertPos, from.node);
  dispatch(tr);
}

function dragHandlePlugin(editor: { view: EditorView }) {
  return new Plugin({
    key: DragHandleKey,
    view(view) {
      const handle = document.createElement("div");
      handle.className = "block-drag-handle";
      handle.innerHTML = "⋮⋮";
      handle.contentEditable = "false";
      document.body.appendChild(handle);

      let currentBlock: BlockInfo | null = null;
      let dragging = false;
      let dragFrom: number | null = null;

      const updateHandle = (e: MouseEvent) => {
        const { view: v } = editor;
        const coords = v.posAtCoords({ left: e.clientX, top: e.clientY });
        if (!coords) {
          handle.style.display = "none";
          return;
        }
        const pos = coords.pos;
        const blockStart = posAtBlockStart(v, pos);
        if (blockStart == null) {
          handle.style.display = "none";
          return;
        }
        // 块 DOM 位置
        const nodeDom = v.nodeDOM(blockStart) as HTMLElement | null;
        if (!nodeDom) {
          handle.style.display = "none";
          return;
        }
        const rect = nodeDom.getBoundingClientRect();
        // 手柄出现在块左侧
        if (e.clientX < rect.left - 2 && e.clientY >= rect.top && e.clientY <= rect.bottom + 4) {
          const blocks = collectBlocks(v);
          currentBlock = blocks.find((b) => b.start === blockStart) ?? null;
          handle.style.display = "flex";
          handle.style.left = `${rect.left - 22}px`;
          handle.style.top = `${rect.top + (rect.height - 20) / 2}px`;
        } else {
          handle.style.display = "none";
        }
      };

      const onMouseMove = (e: MouseEvent) => {
        if (dragging && dragFrom != null) {
          const { view: v } = editor;
          const coords = v.posAtCoords({ left: e.clientX, top: e.clientY });
          if (!coords) return;
          const targetStart = posAtBlockStart(v, coords.pos);
          if (targetStart == null || targetStart === dragFrom) return;
          // 根据鼠标在目标块的上/下半决定插到前/后
          const nodeDom = v.nodeDOM(targetStart) as HTMLElement | null;
          if (nodeDom) {
            const rect = nodeDom.getBoundingClientRect();
            const insertAt = e.clientY < rect.top + rect.height / 2 ? targetStart : targetStart + (nodeDom.textContent ? 1 : 1);
            moveBlock(v, dragFrom, targetStart);
            dragFrom = insertAt; // 简化：下次比较基于新位置
          }
          return;
        }
        updateHandle(e);
      };

      const onMouseDown = (e: MouseEvent) => {
        if ((e.target as HTMLElement).classList.contains("block-drag-handle")) {
          e.preventDefault();
          dragging = true;
          dragFrom = currentBlock?.start ?? null;
        }
      };

      const onMouseUp = () => {
        dragging = false;
        dragFrom = null;
        handle.style.display = "none";
      };

      view.dom.parentElement?.addEventListener("mousemove", onMouseMove);
      view.dom.parentElement?.addEventListener("mousedown", onMouseDown);
      window.addEventListener("mouseup", onMouseUp);

      return {
        destroy() {
          handle.remove();
          view.dom.parentElement?.removeEventListener("mousemove", onMouseMove);
          view.dom.parentElement?.removeEventListener("mousedown", onMouseDown);
          window.removeEventListener("mouseup", onMouseUp);
        },
      };
    },
  });
}

/** 查找 pos 所在块的起始位置（doc 顶层） */
function posAtBlockStart(view: EditorView, pos: number): number | null {
  const { doc } = view.state;
  if (pos < 0 || pos > doc.content.size) return null;
  let found: number | null = null;
  doc.forEach((node, offset) => {
    if (pos >= offset && pos <= offset + node.nodeSize) {
      found = offset;
    }
  });
  return found;
}

/** 块拖拽 + Ctrl+D 复制当前块 */
export const DragHandle = Extension.create({
  name: "dragHandle",

  addProseMirrorPlugins() {
    return [dragHandlePlugin(this.editor as any)];
  },

  addKeyboardShortcuts() {
    return {
      "Ctrl-d": () => {
        const { state } = this.editor.view;
        const { $from } = state.selection;
        const pos = $from.before(1);
        const node = $from.node(1);
        if (node && pos != null) {
          this.editor
            .chain()
            .focus()
            .insertContentAt(pos + node.nodeSize, node.toJSON())
            .run();
        }
        return true;
      },
    };
  },
});

export default DragHandle;
