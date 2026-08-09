/** 模板变量替换引擎 */

export function pad(n: number, len = 2): string {
  return String(n).padStart(len, "0");
}

export function formatDate(d: Date, fmt: string): string {
  const map: Record<string, string> = {
    YYYY: String(d.getFullYear()),
    MM: pad(d.getMonth() + 1),
    DD: pad(d.getDate()),
    HH: pad(d.getHours()),
    mm: pad(d.getMinutes()),
    ss: pad(d.getSeconds()),
  };
  return fmt.replace(/YYYY|MM|DD|HH|mm|ss/g, (m) => map[m] ?? m);
}

const WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

export interface TemplateVars {
  title?: string;
}

/** 渲染模板：{{变量}}、{{date:格式}}、{{if:}}…{{else}}…{{endif}}、{{each:}}…{{endeach}} */
export function renderTemplate(tpl: string, vars: TemplateVars = {}, clipboardText = ""): string {
  const now = new Date();
  const yesterday = new Date(now.getTime() - 86400000);
  const tomorrow = new Date(now.getTime() + 86400000);

  let out = tpl;

  // 带格式的变量：{{date:YYYY-MM-DD}}、{{time:HH:mm}}
  out = out.replace(/\{\{(date|time):([^}]+)\}\}/g, (_m, kind: string, fmt: string) => {
    return kind === "date" ? formatDate(now, fmt) : formatDate(now, fmt);
  });

  const values: Record<string, string> = {
    "date": formatDate(now, "YYYY-MM-DD"),
    "time": formatDate(now, "HH:mm:ss"),
    "title": vars.title ?? "",
    "yesterday": formatDate(yesterday, "YYYY-MM-DD"),
    "tomorrow": formatDate(tomorrow, "YYYY-MM-DD"),
    "weekday": WEEKDAYS[now.getDay()],
    "month": String(now.getMonth() + 1),
    "year": String(now.getFullYear()),
    "random": Math.random().toString(36).slice(2, 10),
    "clipboard": clipboardText,
    "cursor": "",
  };

  // each 循环：{{each:变量}}...{{item}}...{{endeach}}
  out = out.replace(/\{\{each:([^}]+)\}\}([\s\S]*?)\{\{endeach\}\}/g, (_m, name: string, body: string) => {
    const v = values[name.trim()] ?? "";
    const items = v ? v.split(/[,，]/).map((s) => s.trim()).filter(Boolean) : [];
    return items.map((item) => body.split("{{item}}").join(item)).join("\n");
  });

  // if 条件：{{if:变量}} / {{if:变量==值}} / {{if:变量!=值}}
  out = out.replace(
    /\{\{if:([^}]+)\}\}([\s\S]*?)(?:\{\{else\}\}([\s\S]*?))?\{\{endif\}\}/g,
    (_m, cond: string, ifBody: string, elseBody?: string) => {
      let pass = false;
      const c = cond.trim();
      if (c.includes("==")) {
        const [k, v] = c.split("==");
        pass = String(values[k.trim()] ?? "") === v.trim();
      } else if (c.includes("!=")) {
        const [k, v] = c.split("!=");
        pass = String(values[k.trim()] ?? "") !== v.trim();
      } else {
        pass = Boolean(values[c] && values[c].trim());
      }
      return pass ? ifBody : (elseBody ?? "");
    }
  );

  for (const [k, v] of Object.entries(values)) {
    out = out.split(`{{${k}}}`).join(v);
  }
  return out;
}

/** 读取剪贴板文本（权限失败返回空） */
export async function readClipboardText(): Promise<string> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}

/** 今日笔记默认模板 */
export function dailyNoteTemplate(): string {
  return [
    "# {{date}}",
    "",
    "## 今日计划",
    "- [ ] 待办事项",
    "",
    "## 日志",
    "",
    "## 今日小结",
    "",
  ].join("\n");
}

/** 今天的文件名（YYYY-MM-DD） */
export function todayTitle(): string {
  return formatDate(new Date(), "YYYY-MM-DD");
}
