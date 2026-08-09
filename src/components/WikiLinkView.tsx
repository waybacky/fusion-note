import React from "react";
import { NodeViewWrapper } from "@tiptap/react";

interface Props {
  node: any;
  editor: any;
  selected: boolean;
}

/** [[链接]] 节点视图：渲染为可点击链接，悬停显示预览，点击跳转 */
const WikiLinkView: React.FC<Props> = ({ node, selected }) => {
  const title = node.attrs.title;
  const label = title.includes("|") ? title.slice(title.lastIndexOf("|") + 1) : title.split("#")[0];

  const open = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent("fn-open-note", { detail: title }));
  };

  return (
    <NodeViewWrapper as="span" data-drag-handle={false}>
      <span
        contentEditable={false}
        className={`wikilink ${selected ? "selected" : ""}`}
        title={`打开「${title}」`}
        onClick={open}
      >
        {label}
      </span>
    </NodeViewWrapper>
  );
};

export default WikiLinkView;
