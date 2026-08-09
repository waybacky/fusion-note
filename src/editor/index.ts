import { Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import Image from "@tiptap/extension-image";
import Highlight from "@tiptap/extension-highlight";
import { Markdown } from "tiptap-markdown";
import WikiLink from "./wikilink";
import SlashCommand from "./slash";
import DragHandle from "./dragHandle";
import DatabaseEmbed from "./databaseEmbed";
import Embed from "./embed";
import { registerHighlightRule } from "./markdownSyntax";

const MarkdownHighlight = Highlight.extend({
  addStorage() {
    return {
      markdown: {
        serialize: { open: "==", close: "==", mixable: true, expelEnclosingWhitespace: true },
        parse: { setup: registerHighlightRule },
      },
    };
  },
});

/** 标题级别快捷键：Ctrl+Shift+数字 */
const HeadingKeymap = Extension.create({
  name: "headingKeymap",
  addKeyboardShortcuts() {
    const map: Record<string, () => boolean> = {};
    for (let level = 1; level <= 6; level++) {
      map[`Ctrl-Shift-${level}`] = () =>
        this.editor.chain().focus().toggleHeading({ level: level as any }).run();
    }
    return map;
  },
});

export function createExtensions() {
  return [
    StarterKit.configure({
      link: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      codeBlock: { languageClassPrefix: "language-" },
    }),
    Placeholder.configure({
      placeholder: "输入 / 唤出命令，输入 [[ 创建双向链接…",
    }),
    Link.configure({
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({
      resizable: true,
      allowTableNodeSelection: true,
    }),
    TableRow,
    TableCell,
    TableHeader,
    Image.configure({ allowBase64: true, inline: false }),
    MarkdownHighlight,
    WikiLink,
    SlashCommand,
    HeadingKeymap,
    DragHandle,
    DatabaseEmbed,
    Embed,
    Markdown.configure({
      // Complex tables and underline use HTML as the lossless Markdown fallback.
      html: true,
      tightLists: true,
      bulletListMarker: "-",
      linkify: false,
      breaks: false,
      transformPastedText: true,
      transformCopiedText: true,
    }),
  ];
}

export default createExtensions;
