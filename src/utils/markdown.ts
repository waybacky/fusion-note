export interface ParsedNote {
  title: string;
  tags: string[];
  body: string;
  frontmatter: string;
}

/** 解析笔记：剥离 YAML Front Matter */
export function parseNote(content: string, fallbackTitle: string): ParsedNote {
  let frontmatter = "";
  let body = content;
  let title = fallbackTitle;
  const tags: string[] = [];

  if (content.startsWith("---")) {
    const rest = content.slice(3);
    const end = rest.indexOf("\n---");
    if (end >= 0) {
      const fm = rest.slice(0, end);
      frontmatter = `---${fm}\n---`;
      body = rest.slice(end + 4).replace(/^\n+/, "");
      let collectingTags = false;
      for (const line of fm.split("\n")) {
        const t = line.trim();
        if (collectingTags && t.startsWith("- ")) {
          const value = t.slice(2).trim().replace(/^["']|["']$/g, "");
          if (value) tags.push(value);
          continue;
        }
        if (t && !t.startsWith("#")) collectingTags = false;
        if (t.startsWith("title:")) {
          const v = t.slice(6).trim().replace(/^["']|["']$/g, "");
          if (v) title = v;
        } else if (t.startsWith("tags:")) {
          const v = t.slice(5).trim();
          collectingTags = !v;
          if (v.startsWith("[") && v.endsWith("]")) {
            v.slice(1, -1).split(",").forEach((x) => {
              const tag = x.trim().replace(/^["']|["']$/g, "");
              if (tag) tags.push(tag);
            });
          } else if (v) {
            tags.push(v.replace(/^["']|["']$/g, ""));
          }
        }
      }
    }
  }

  return { title, tags, body, frontmatter };
}

/** 组装：front matter + body（更新 updated 时间） */
export function serializeNote(parsed: ParsedNote, body: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

  let fm = parsed.frontmatter;
  if (!fm) {
    fm = `---\ntitle: ${parsed.title}\ncreated: ${ts}\nupdated: ${ts}\ntags: []\n---`;
  } else {
    // 更新 updated 字段
    fm = fm.replace(/^updated:.*$/m, `updated: ${ts}`);
    if (!/^updated:/m.test(fm)) {
      fm = fm.replace(/\n---$/, `\nupdated: ${ts}\n---`);
    }
  }

  const normalizedBody = body.replace(/\s+$/, "");
  return `${fm}\n\n${normalizedBody}\n`;
}
