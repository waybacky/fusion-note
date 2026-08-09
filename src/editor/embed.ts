import { Node, mergeAttributes, InputRule } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import EmbedView from "../components/EmbedView";
import { registerEmbedRule } from "./markdownSyntax";

/**
 * 媒体嵌入块：!video:url / !web:url
 * 视频用 iframe 播放器嵌入，网页用 iframe 预览
 */
export const Embed = Node.create({
  name: "embed",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      type: { default: "web" },
      url: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-embed]",
        getAttrs: (el) => ({
          type: (el as HTMLElement).getAttribute("data-embed-type") ?? "web",
          url: (el as HTMLElement).getAttribute("data-embed") ?? "",
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-embed": HTMLAttributes.url ?? "",
        "data-embed-type": HTMLAttributes.type ?? "web",
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        parse: { setup: (md: any) => registerEmbedRule(md, "media") },
        serialize(state: any, node: any) {
          state.write(`!${node.attrs.type}:${node.attrs.url}`);
          state.closeBlock(node);
        },
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(EmbedView as any);
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^!(video|web):(\S+)\s$/,
        handler: ({ state, range, match }: any) => {
          const node = state.schema.nodes.embed.create({
            type: match[1],
            url: match[2],
          });
          state.tr.replaceRangeWith(range.from, range.to, node);
        },
      }),
    ];
  },
});

export default Embed;
