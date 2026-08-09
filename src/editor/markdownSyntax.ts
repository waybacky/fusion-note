/** Register a real Markdown block rule so fenced examples remain literal text. */
export function registerEmbedRule(md: any, kind: "database" | "media") {
  const name = `fusion_${kind}_embed`;
  if (md.renderer.rules[name]) return;
  md.block.ruler.before("paragraph", name, (state: any, startLine: number, _endLine: number, silent: boolean) => {
    if (state.sCount[startLine] - state.blkIndent >= 4) return false;
    const line = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]);
    const match = kind === "database" ? /^!db:(.+?)\s*$/.exec(line) : /^!(video|web):(.+?)\s*$/.exec(line);
    if (!match) return false;
    if (silent) return true;
    const token = state.push(name, "div", 0);
    token.block = true;
    token.map = [startLine, startLine + 1];
    token.meta = kind === "database" ? { path: match[1] } : { type: match[1], url: match[2] };
    state.line = startLine + 1;
    return true;
  }, { alt: ["paragraph", "reference", "blockquote", "list"] });
  md.renderer.rules[name] = (tokens: any[], index: number) => {
    const attrs = tokens[index].meta;
    const escape = md.utils.escapeHtml;
    return kind === "database"
      ? `<div data-db-embed="${escape(attrs.path)}"></div>\n`
      : `<div data-embed-type="${attrs.type}" data-embed="${escape(attrs.url)}"></div>\n`;
  };
}

/** Obsidian's ==highlight== syntax, without touching code or escaped delimiters. */
export function registerHighlightRule(md: any) {
  if (md.renderer.rules.fusion_highlight_open) return;
  md.inline.ruler.before("emphasis", "fusion_highlight", (state: any, silent: boolean) => {
    const start = state.pos;
    if (state.src.slice(start, start + 2) !== "==") return false;
    let end = start + 2;
    while ((end = state.src.indexOf("==", end)) !== -1) {
      if (state.src[end - 1] !== "\\") break;
      end += 2;
    }
    if (end < 0 || end === start + 2 || /\n/.test(state.src.slice(start + 2, end))) return false;
    if (!silent) {
      state.push("fusion_highlight_open", "mark", 1);
      const children: any[] = [];
      state.md.inline.parse(state.src.slice(start + 2, end), state.md, state.env, children);
      state.tokens.push(...children);
      state.push("fusion_highlight_close", "mark", -1);
    }
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.fusion_highlight_open = () => "<mark>";
  md.renderer.rules.fusion_highlight_close = () => "</mark>";
}

/** Parse wiki links as an inline node; Markdown's code and fence rules remain authoritative. */
export function registerWikiLinkRule(md: any) {
  if (md.renderer.rules.fusion_wikilink) return;
  md.inline.ruler.before("link", "fusion_wikilink", (state: any, silent: boolean) => {
    const start = state.pos;
    if (state.src.slice(start, start + 2) !== "[[" || state.src[start - 1] === "\\") return false;
    const end = state.src.indexOf("]]", start + 2);
    if (end < 0 || end === start + 2 || state.src.slice(start + 2, end).includes("\n")) return false;
    if (!silent) {
      const token = state.push("fusion_wikilink", "span", 0);
      token.meta = { target: state.src.slice(start + 2, end) };
    }
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.fusion_wikilink = (tokens: any[], index: number) => {
    const target = md.utils.escapeHtml(tokens[index].meta.target);
    return `<span data-wikilink="" title="${target}"></span>`;
  };
}
