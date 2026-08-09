import type { PageInfo } from "../api";

const noExtension = (value: string) => value.replace(/\.(?:md|markdown|txt)$/i, "");
const normalize = (value: string): string | null => {
  const parts: string[] = [];
  for (const part of value.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (!parts.length) return null; parts.pop(); }
    else parts.push(part);
  }
  return parts.join("/");
};

/** Mirrors the vault index: path first, then a unique basename/title/alias. */
export function resolvePageReference(pages: PageInfo[], raw: string, fromPath: string): PageInfo | undefined {
  const target = raw.split(/[|#]/, 1)[0].trim().replace(/\\/g, "/");
  if (!target) return pages.find(page => page.path === fromPath);
  const dir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  const local = dir ? `${dir}/${target}` : target;
  const candidates = target.startsWith("/") ? [normalize(target)] :
    target.startsWith("./") || target.startsWith("../") || !target.includes("/")
      ? [normalize(local), normalize(target)] : [normalize(target), normalize(local)];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const found = pages.find(page => noExtension(page.path).toLowerCase() === noExtension(candidate).toLowerCase());
    if (found) return found;
  }
  if (target.includes("/")) return undefined;
  const name = noExtension(target).toLowerCase();
  const matches = pages.filter(page => noExtension(page.path.split("/").pop() ?? "").toLowerCase() === name ||
    page.title.toLowerCase() === name || page.aliases?.some(alias => alias.toLowerCase() === name));
  return matches.length === 1 ? matches[0] : undefined;
}

export function noteCreationTarget(raw: string, fromPath: string): { title: string; folder?: string } | null {
  const target = raw.split(/[|#]/, 1)[0].trim().replace(/\\/g, "/");
  if (!target) return null;
  const dir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  const explicit = target.includes("/");
  const candidate = explicit && !target.startsWith("/") && (target.startsWith("./") || target.startsWith("../"))
    ? `${dir}/${target}` : target;
  const path = normalize(candidate);
  if (!path) return null;
  const segments = path.split("/");
  const title = noExtension(segments.pop() ?? "").trim();
  if (!title || title === "." || title === "..") return null;
  return { title, folder: explicit ? segments.join("/") || undefined : undefined };
}
