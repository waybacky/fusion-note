import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { Suggestion } from "@tiptap/suggestion";
import { PluginKey } from "@tiptap/pm/state";
import { api } from "../api";
import WikiLinkView from "../components/WikiLinkView";
import SuggestionList, { SuggestionItem } from "../components/SuggestionList";
import { createSuggestionRenderer } from "./suggestionRenderer";
import { registerWikiLinkRule } from "./markdownSyntax";

export const WikiLinkSuggestKey = new PluginKey("wikiLinkSuggest");

export interface WikiLinkSuggestion {
  title: string;
  exists: boolean;
}

export const WikiLink = Node.create({
  name: "wikilink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      title: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-wikilink]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-wikilink": "",
        title: HTMLAttributes.title ?? "",
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        parse: { setup: registerWikiLinkRule },
        serialize(state: any, node: any) {
          state.write(`[[${node.attrs.title}]]`);
        },
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(WikiLinkView as any);
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      Suggestion<SuggestionItem<WikiLinkSuggestion>>({
        editor,
        pluginKey: WikiLinkSuggestKey,
        char: "[",
        allowSpaces: true,
        startOfLine: false,
        decorationTag: "span",
        decorationClass: "wikilink-marker",
        items: async ({ query }): Promise<SuggestionItem<WikiLinkSuggestion>[]> => {
          // 仅当输入了 [[ 才触发（query 会带上前导 [）
          if (!query.startsWith("[")) return [];
          const q = query.slice(1).trim();
          if (!q) {
            // 空查询：显示最近页面
            const pages = await api.notesList();
            return pages.slice(0, 8).map((p) => ({
              id: p.title,
              label: p.title,
              description: p.path,
              data: { title: p.title, exists: true },
            }));
          }
          const titles = await api.linkSuggest(q, 8);
          const items: SuggestionItem<WikiLinkSuggestion>[] = titles.map((t) => ({
            id: t,
            label: t,
            data: { title: t, exists: true },
          }));
          // 无匹配时提供"创建新页面"
          if (items.length === 0 || !items.some((i) => i.label === q)) {
            items.push({
              id: `__create__${q}`,
              label: `创建页面「${q}」`,
              description: "点击创建新笔记",
              data: { title: q, exists: false },
            });
          }
          return items;
        },
        render: () =>
          createSuggestionRenderer<{
            placeholder: string;
            onCreate: (title: string) => void;
          }>(SuggestionList as any, {
            placeholder: "搜索页面…",
            onCreate: async (title: string) => {
              const rel = await api.noteCreate(title);
              // 通知 App 刷新并打开新页面
              window.dispatchEvent(
                new CustomEvent("fn-page-created", { detail: { title, path: rel } })
              );
            },
          }),
        command: ({ editor: ed, range, props }) => {
          ed.chain()
            .focus()
            .deleteRange(range)
            .insertContent({ type: "wikilink", attrs: { title: props.data.title } })
            .run();
        },
      }),
    ];
  },
});

export default WikiLink;
