import { Extension } from "@tiptap/core";
import { Suggestion } from "@tiptap/suggestion";
import { PluginKey } from "@tiptap/pm/state";
import { Editor } from "@tiptap/react";
import SuggestionList, { SuggestionItem } from "../components/SuggestionList";
import { createSuggestionRenderer } from "./suggestionRenderer";

export const SlashSuggestKey = new PluginKey("slashSuggest");

interface SlashCommand {
  title: string;
  group: string;
  keywords?: string;
  action: (editor: Editor) => void;
}

const commands: SlashCommand[] = [
  {
    title: "文本",
    group: "基础块",
    action: (e) => e.chain().focus().setParagraph().run(),
  },
  { title: "标题 1", group: "标题", keywords: "H1 大标题", action: (e) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { title: "标题 2", group: "标题", keywords: "H2", action: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { title: "标题 3", group: "标题", keywords: "H3", action: (e) => e.chain().focus().toggleHeading({ level: 3 }).run() },
  { title: "标题 4", group: "标题", keywords: "H4", action: (e) => e.chain().focus().toggleHeading({ level: 4 }).run() },
  { title: "无序列表", group: "列表", keywords: "bullet", action: (e) => e.chain().focus().toggleBulletList().run() },
  { title: "有序列表", group: "列表", keywords: "ordered number", action: (e) => e.chain().focus().toggleOrderedList().run() },
  { title: "任务列表", group: "列表", keywords: "todo checkbox 待办", action: (e) => e.chain().focus().toggleTaskList().run() },
  { title: "引用块", group: "基础块", keywords: "quote blockquote", action: (e) => e.chain().focus().toggleBlockquote().run() },
  { title: "代码块", group: "基础块", keywords: "code", action: (e) => e.chain().focus().toggleCodeBlock().run() },
  { title: "分割线", group: "基础块", keywords: "hr divider", action: (e) => e.chain().focus().setHorizontalRule().run() },
  { title: "表格", group: "媒体", keywords: "table 表格", action: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { title: "页面引用（双向链接）", group: "链接", keywords: "[[ wiki link 双向链接", action: (e) => e.chain().focus().insertContent("[[ ").run() },
  {
    title: "嵌入数据库",
    group: "媒体",
    keywords: "db database 数据库 嵌入",
    action: () => window.dispatchEvent(new CustomEvent("fn-insert-database")),
  },
  {
    title: "嵌入视频",
    group: "媒体",
    keywords: "video youtube bilibili 视频",
    action: () => window.dispatchEvent(new CustomEvent("fn-insert-embed", { detail: "video" })),
  },
  {
    title: "嵌入网页",
    group: "媒体",
    keywords: "web iframe 网页 嵌入",
    action: () => window.dispatchEvent(new CustomEvent("fn-insert-embed", { detail: "web" })),
  },
];

function filterCommands(query: string): SlashCommand[] {
  const q = query.toLowerCase().trim();
  if (!q) return commands;
  return commands.filter((c) => {
    const hay = `${c.title} ${c.group} ${c.keywords ?? ""}`.toLowerCase();
    return hay.includes(q) || c.title.toLowerCase().includes(q);
  });
}

export const SlashCommand = Extension.create({
  name: "slashCommand",

  addOptions() {
    return {
      suggestion: {
        char: "/",
        pluginKey: SlashSuggestKey,
        startOfLine: false,
        allowSpaces: true,
        command: ({ editor, range, props }: any) => {
          editor.chain().focus().deleteRange(range).run();
          (props as SlashCommand).action(editor);
        },
        items: ({ query }: any): SuggestionItem<SlashCommand>[] =>
          filterCommands(query).map((c) => ({
            id: c.title,
            label: c.title,
            description: c.group,
            data: c,
          })),
        render: () =>
          createSuggestionRenderer(SuggestionList as any, {
            placeholder: "输入块类型…",
          }),
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        ...this.options.suggestion,
      }),
    ];
  },
});

export default SlashCommand;
