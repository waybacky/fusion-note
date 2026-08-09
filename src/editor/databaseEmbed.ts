import { Node, mergeAttributes, InputRule } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import DatabaseEmbedView from "../components/DatabaseEmbedView";
import { registerEmbedRule } from "./markdownSyntax";

/**
 * 数据库嵌入块：!db:databases/xxx.json
 * 序列化回 Markdown 时保持该语法（Obsidian 兼容风格）
 */
export const DatabaseEmbed = Node.create({
  name: "databaseEmbed",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      path: { default: "" },
    };
  },

  parseHTML() {
    return [
      {
        tag: "div[data-db-embed]",
        getAttrs: (el) => ({ path: (el as HTMLElement).getAttribute("data-db-embed") ?? "" }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-db-embed": HTMLAttributes.path ?? "" }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        parse: { setup: (md: any) => registerEmbedRule(md, "database") },
        serialize(state: any, node: any) {
          state.write(`!db:${node.attrs.path}`);
          state.closeBlock(node);
        },
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(DatabaseEmbedView as any);
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^!db:(\S+)\s$/,
        handler: ({ state, range, match }: any) => {
          const node = state.schema.nodes.databaseEmbed.create({ path: match[1] });
          state.tr.replaceRangeWith(range.from, range.to, node);
        },
      }),
    ];
  },
});

export default DatabaseEmbed;
