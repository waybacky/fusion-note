use std::path::Path;

#[derive(Clone, Debug)]
pub struct LinkPage {
    pub path: String,
    pub title: String,
    pub aliases: Vec<String>,
}

#[derive(Debug)]
pub struct WikiReference {
    pub start: usize,
    pub end: usize,
    pub target: String,
    pub suffix: String,
    pub line: usize,
    pub context: String,
}

pub fn without_extension(path: &str) -> &str {
    for suffix in [".markdown", ".md", ".txt"] {
        if path.to_lowercase().ends_with(suffix) {
            return &path[..path.len() - suffix.len()];
        }
    }
    path
}

fn normalized(path: &str) -> Option<String> {
    let path = path.replace('\\', "/");
    let mut parts = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => (),
            ".." => { parts.pop()?; }
            _ => parts.push(part),
        }
    }
    Some(parts.join("/"))
}

/// Resolve paths before titles; ambiguous global names must never link two unrelated notes.
pub fn resolve<'a>(pages: &'a [LinkPage], raw: &str, from_path: &str) -> Option<&'a LinkPage> {
    let raw = raw.split(['#', '|']).next().unwrap_or("").trim();
    if raw.is_empty() {
        return pages.iter().find(|p| p.path == from_path);
    }
    let target = raw.replace('\\', "/");
    let matches_path = |page: &&LinkPage, candidate: &str| {
        without_extension(&page.path).eq_ignore_ascii_case(without_extension(candidate))
    };
    let parent = from_path.rsplit_once('/').map(|(parent, _)| parent).unwrap_or("");
    let local = if parent.is_empty() { target.clone() } else { format!("{}/{}", parent, target) };
    let candidates = if target.starts_with('/') {
        vec![normalized(&target)]
    } else if target.starts_with("./") || target.starts_with("../") || !target.contains('/') {
        vec![normalized(&local), normalized(&target)]
    } else {
        vec![normalized(&target), normalized(&local)]
    };
    for candidate in candidates.into_iter().flatten() {
        if let Some(page) = pages.iter().find(|p| matches_path(p, &candidate)) { return Some(page); }
    }
    if target.contains('/') { return None; }
    let name = without_extension(&target);
    let matching: Vec<_> = pages.iter().filter(|page| {
        let basename = Path::new(&page.path).file_name().and_then(|p| p.to_str()).unwrap_or("");
        without_extension(basename).eq_ignore_ascii_case(name)
            || page.title.eq_ignore_ascii_case(name)
            || page.aliases.iter().any(|alias| alias.eq_ignore_ascii_case(name))
    }).collect();
    if matching.len() == 1 { Some(matching[0]) } else { None }
}

/// Preserve byte offsets for safe rewrites while ignoring frontmatter, fences and inline code.
pub fn wiki_references(content: &str) -> Vec<WikiReference> {
    let re = regex::Regex::new(r"\[\[([^\[\]\r\n]+)\]\]").unwrap();
    let inline_code = regex::Regex::new(r"(`+)[^`]*`+").unwrap();
    let mut references = Vec::new();
    let mut offset = 0;
    let mut fence: Option<(char, usize)> = None;
    let mut frontmatter = false;
    for (line_number, line) in content.split_inclusive('\n').enumerate() {
        let trimmed = line.trim();
        if line_number == 0 && trimmed == "---" { frontmatter = true; offset += line.len(); continue; }
        if frontmatter {
            if trimmed == "---" || trimmed == "..." { frontmatter = false; }
            offset += line.len(); continue;
        }
        let marker = trimmed.chars().next().unwrap_or(' ');
        let length = trimmed.chars().take_while(|c| *c == marker).count();
        if let Some((active, size)) = fence {
            if marker == active && length >= size { fence = None; }
            offset += line.len(); continue;
        }
        if (marker == '`' || marker == '~') && length >= 3 {
            fence = Some((marker, length)); offset += line.len(); continue;
        }
        let code_ranges: Vec<_> = inline_code.find_iter(line).map(|m| m.range()).collect();
        for cap in re.captures_iter(line) {
            let whole = cap.get(0).unwrap();
            let escaped = line[..whole.start()].chars().rev().take_while(|c| *c == '\\').count() % 2 == 1;
            if escaped || code_ranges.iter().any(|range| range.contains(&whole.start())) { continue; }
            let inner = cap.get(1).unwrap().as_str();
            let end = inner.find(['#', '|']).unwrap_or(inner.len());
            references.push(WikiReference {
                start: offset + whole.start(), end: offset + whole.end(),
                target: inner[..end].trim().to_string(), suffix: inner[end..].to_string(),
                line: line_number, context: trimmed.chars().take(160).collect(),
            });
        }
        offset += line.len();
    }
    references
}

/// Rewrites only references that resolved to the renamed page before the move.
pub fn rewrite_links(content: &str, from_path: &str, pages: &[LinkPage], old_path: &str, new_path: &str) -> String {
    let mut result = content.to_string();
    for reference in wiki_references(content).into_iter().rev() {
        if let Some(page) = resolve(pages, &reference.target, from_path) {
            let target_path = if page.path == old_path { new_path } else { &page.path };
            // Outgoing relative references in a moved note must also retain their original destination.
            if page.path == old_path || (from_path == old_path && !reference.target.is_empty()) {
                let replacement = format!("[[/{}{}]]", without_extension(target_path), reference.suffix);
                result.replace_range(reference.start..reference.end, &replacement);
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pages() -> Vec<LinkPage> {
        vec![
            LinkPage { path: "work/Plan.md".into(), title: "Roadmap".into(), aliases: vec!["路线图".into()] },
            LinkPage { path: "home/Plan.md".into(), title: "Plan".into(), aliases: vec![] },
        ]
    }

    #[test]
    fn resolves_paths_aliases_and_ambiguous_names() {
        let pages = pages();
        assert_eq!(resolve(&pages, "Plan#目标|显示", "work/Index.md").unwrap().path, "work/Plan.md");
        assert_eq!(resolve(&pages, "../home/Plan.md", "work/Index.md").unwrap().path, "home/Plan.md");
        assert_eq!(resolve(&pages, "路线图", "Index.md").unwrap().path, "work/Plan.md");
        assert!(resolve(&pages, "Plan", "Index.md").is_none());
    }

    #[test]
    fn parses_alias_after_heading_and_ignores_examples() {
        let content = "---\ntitle: '[[metadata]]'\n---\n[[work/Plan#目标|路线图]]\n`[[inline]]` \\[[escaped]]\n```md\n[[fenced]]\n```\n![[home/Plan]]";
        let refs = wiki_references(content);
        assert_eq!(refs.len(), 2);
        assert_eq!(refs[0].target, "work/Plan");
        assert_eq!(refs[0].suffix, "#目标|路线图");
    }

    #[test]
    fn rename_preserves_alias_anchor_and_other_same_named_page() {
        let pages = pages();
        let content = "[[Plan#目标|别名]] and [[../home/Plan]] and `[[Plan]]`";
        let rewritten = rewrite_links(content, "work/Index.md", &pages, "work/Plan.md", "archive/New.md");
        assert_eq!(rewritten, "[[/archive/New#目标|别名]] and [[../home/Plan]] and `[[Plan]]`");
    }
}
