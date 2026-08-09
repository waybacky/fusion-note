use rusqlite::{Connection, params};
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;
use crate::note_links::{self, LinkPage};
use std::collections::HashSet;

/// 页面记录（供前端展示）
#[derive(Serialize, Clone, Debug)]
pub struct PageInfo {
    pub path: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    pub aliases: Vec<String>,
}

/// 反向链接记录
#[derive(Serialize, Clone, Debug)]
pub struct Backlink {
    pub from_path: String,
    pub from_title: String,
    pub context: String,
}

/// 搜索结果
#[derive(Serialize, Clone, Debug)]
pub struct SearchHit {
    pub path: String,
    pub title: String,
    pub snippet: String,
    pub updated_at: String,
}

pub struct IndexDb {
    conn: Mutex<Connection>,
}

impl IndexDb {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        let conn = Connection::open(db_path).map_err(|e| e.to_string());
        let conn = match conn {
            Ok(c) => c,
            Err(e) => return Err(e),
        };
        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(|e| e.to_string())?;
        // 注册 REGEXP 函数（供 re: 正则搜索）
        let _ = conn.create_scalar_function(
            "regexp",
            2,
            rusqlite::functions::FunctionFlags::SQLITE_UTF8 | rusqlite::functions::FunctionFlags::SQLITE_DETERMINISTIC,
            |ctx| {
                let pattern: String = ctx.get(0)?;
                let text: String = ctx.get(1)?;
                let re = regex::Regex::new(&pattern)
                    .map_err(|e| rusqlite::Error::UserFunctionError(e.into()))?;
                Ok(re.is_match(&text))
            },
        );
        let db = IndexDb {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS pages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT UNIQUE NOT NULL,
                title TEXT NOT NULL,
                created_at TEXT DEFAULT '',
                updated_at TEXT DEFAULT '',
                content TEXT DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS links (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                from_path TEXT NOT NULL,
                to_title TEXT NOT NULL,
                position INTEGER DEFAULT 0,
                context TEXT DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS tags (
                page_path TEXT NOT NULL,
                tag_name TEXT NOT NULL
            );
            CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(
                content, title,
                content='pages', content_rowid='id'
            );
            CREATE TRIGGER IF NOT EXISTS pages_ai AFTER INSERT ON pages BEGIN
                INSERT INTO pages_fts(rowid, content, title) VALUES (new.id, new.content, new.title);
            END;
            CREATE TRIGGER IF NOT EXISTS pages_ad AFTER DELETE ON pages BEGIN
                INSERT INTO pages_fts(pages_fts, rowid, content, title) VALUES('delete', old.id, old.content, old.title);
            END;
            CREATE TRIGGER IF NOT EXISTS pages_au AFTER UPDATE ON pages BEGIN
                INSERT INTO pages_fts(pages_fts, rowid, content, title) VALUES('delete', old.id, old.content, old.title);
                INSERT INTO pages_fts(rowid, content, title) VALUES (new.id, new.content, new.title);
            END;
            "#,
        )
        .map_err(|e| e.to_string())
    }

    /// 全量重建索引
    pub fn full_index(&self, root: &Path) -> Result<usize, String> {
        let files = crate::storage::collect_note_files(root);
        let n = files.len();
        let conn = self.conn.lock().unwrap();
        conn.execute_batch("BEGIN").map_err(|e| e.to_string())?;
        let _ = conn.execute_batch("DELETE FROM pages; DELETE FROM links; DELETE FROM tags;");
        for f in &files {
            let full = root.join(f);
            if let Ok(content) = std::fs::read_to_string(&full) {
                Self::index_content(&conn, f, &content);
            }
        }
        conn.execute_batch("COMMIT").map_err(|e| e.to_string())?;
        Ok(n)
    }

    /// 增量索引单个文件（文件存在则 upsert，不存在则删除）
    pub fn index_file(&self, root: &Path, rel_path: &str) -> Result<(), String> {
        let full = root.join(rel_path);
        let conn = self.conn.lock().unwrap();
        if full.is_file() {
            if let Ok(content) = std::fs::read_to_string(&full) {
                Self::index_content(&conn, rel_path, &content);
            }
        } else {
            let _ = conn.execute("DELETE FROM pages WHERE path = ?1", params![rel_path]);
            let _ = conn.execute("DELETE FROM links WHERE from_path = ?1", params![rel_path]);
            let _ = conn.execute("DELETE FROM tags WHERE page_path = ?1", params![rel_path]);
        }
        Ok(())
    }

    /// 索引单个文件内容（事务内调用）
    fn index_content(conn: &Connection, rel_path: &str, content: &str) {
        let title = crate::storage::extract_title(content, &crate::storage::title_from_filename(rel_path));
        let tags = crate::storage::extract_tags(content);
        let now = crate::storage::now_str();
        // upsert pages
        conn.execute(
            r#"INSERT INTO pages (path, title, created_at, updated_at, content)
               VALUES (?1, ?2, ?3, ?4, ?5)
               ON CONFLICT(path) DO UPDATE SET
                 title=excluded.title, updated_at=excluded.updated_at, content=excluded.content"#,
            params![rel_path, title, now, now, content],
        )
        .ok();
        // 重建 links
        conn.execute("DELETE FROM links WHERE from_path = ?1", params![rel_path]).ok();
        for link in note_links::wiki_references(content) {
            conn.execute(
                "INSERT INTO links (from_path, to_title, position, context) VALUES (?1, ?2, ?3, ?4)",
                params![rel_path, link.target, link.line, link.context],
            ).ok();
        }
        // 重建 tags
        conn.execute("DELETE FROM tags WHERE page_path = ?1", params![rel_path]).ok();
        for t in tags {
            conn.execute(
                "INSERT INTO tags (page_path, tag_name) VALUES (?1, ?2)",
                params![rel_path, t],
            )
            .ok();
        }
    }

    /// 列出所有页面
    pub fn list_pages(&self) -> Result<Vec<PageInfo>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT path, title, created_at, updated_at, content FROM pages ORDER BY updated_at DESC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(PageInfo {
                    path: r.get(0)?,
                    title: r.get(1)?,
                    created_at: r.get(2)?,
                    updated_at: r.get(3)?,
                    aliases: crate::storage::frontmatter_list(&r.get::<_, String>(4)?, &["aliases", "alias"]),
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    /// LIKE 通配符转义（% _ \ 按字面匹配）
    fn like_escape(s: &str) -> String {
        s.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
    }

    /// 搜索（支持语法：title:xxx / tag:xxx / path:xxx / -排除 / OR）
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, String> {
        let conn = self.conn.lock().unwrap();
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }

        // 解析查询 token（支持引号短语与 re: 正则）
        struct Token {
            negate: bool,
            field: String, // "full" | "title" | "tag" | "path" | "date" | "re"
            value: String,
        }
        let mut tokens: Vec<Token> = Vec::new();
        let mut or_mode = false;
        // 分词：引号内作为整体，其余按空白切分
        let mut words: Vec<String> = Vec::new();
        let mut buf = String::new();
        let mut in_quote = false;
        for ch in q.chars() {
            if ch == '"' {
                if in_quote {
                    words.push(buf.trim().to_string());
                    buf.clear();
                }
                in_quote = !in_quote;
            } else if ch.is_whitespace() && !in_quote {
                if !buf.trim().is_empty() {
                    words.push(buf.trim().to_string());
                    buf.clear();
                }
            } else {
                buf.push(ch);
            }
        }
        if !buf.trim().is_empty() {
            words.push(buf.trim().to_string());
        }
        for token_str in words {
            if token_str.eq_ignore_ascii_case("OR") {
                or_mode = true;
                continue;
            }
            let (negate, body) = if let Some(b) = token_str.strip_prefix('-') {
                (true, b)
            } else {
                (false, token_str.as_str())
            };
            if body.is_empty() {
                continue;
            }
            let (field, value) = if let Some(v) = body.strip_prefix("title:") {
                ("title".to_string(), v.to_string())
            } else if let Some(v) = body.strip_prefix("tag:") {
                ("tag".to_string(), v.to_string())
            } else if let Some(v) = body.strip_prefix("path:") {
                ("path".to_string(), v.to_string())
            } else if let Some(v) = body.strip_prefix("date:") {
                ("date".to_string(), v.to_string())
            } else if let Some(v) = body.strip_prefix("re:") {
                ("re".to_string(), v.to_string())
            } else {
                ("full".to_string(), body.to_string())
            };
            tokens.push(Token { negate, field, value });
        }
        if tokens.is_empty() {
            return Ok(Vec::new());
        }

        // 构建 WHERE
        let mut wheres: Vec<String> = Vec::new();
        let mut params: Vec<String> = Vec::new();
        let mut full_terms: Vec<String> = Vec::new();
        for t in &tokens {
            let like = format!("%{}%", Self::like_escape(&t.value));
            match t.field.as_str() {
                "title" => {
                    wheres.push(format!("p.title {} LIKE ?{} ESCAPE '\\'", if t.negate { "NOT" } else { "" }, params.len() + 1));
                    params.push(like);
                }
                "tag" => {
                    // 子查询：页面是否含该标签
                    wheres.push(format!(
                        "p.path {} IN (SELECT page_path FROM tags WHERE tag_name LIKE ?{} ESCAPE '\\')",
                        if t.negate { "NOT" } else { "" },
                        params.len() + 1
                    ));
                    params.push(like);
                }
                "path" => {
                    wheres.push(format!("p.path {} LIKE ?{} ESCAPE '\\'", if t.negate { "NOT" } else { "" }, params.len() + 1));
                    params.push(like);
                }
                "date" => {
                    let v = t.value.trim();
                    if v.starts_with('>') {
                        wheres.push(format!("{}(p.updated_at >= ?{})", if t.negate { "NOT " } else { "" }, params.len() + 1));
                        params.push(v[1..].trim().to_string());
                    } else if v.starts_with('<') {
                        wheres.push(format!("{}(p.updated_at <= ?{})", if t.negate { "NOT " } else { "" }, params.len() + 1));
                        params.push(v[1..].trim().to_string());
                    } else if v.len() == 7 {
                        // 月份匹配
                        wheres.push(format!(
                            "p.updated_at {} LIKE ?{} ESCAPE '\\'",
                            if t.negate { "NOT" } else { "" },
                            params.len() + 1
                        ));
                        params.push(format!("{}%", Self::like_escape(v)));
                    } else if v.len() >= 10 {
                        wheres.push(format!(
                            "p.updated_at {} LIKE ?{} ESCAPE '\\'",
                            if t.negate { "NOT" } else { "" },
                            params.len() + 1
                        ));
                        params.push(format!("{}%", Self::like_escape(&v[..10])));
                    } else {
                        wheres.push(format!(
                            "p.updated_at {} LIKE ?{} ESCAPE '\\'",
                            if t.negate { "NOT" } else { "" },
                            params.len() + 1
                        ));
                        params.push(like);
                    }
                }
                "re" => {
                    // 正则：re:pattern → REGEXP 函数（title/content 任一匹配）
                    wheres.push(format!(
                        "{}(p.title REGEXP ?{} OR p.content REGEXP ?{})",
                        if t.negate { "NOT " } else { "" },
                        params.len() + 1,
                        params.len() + 2
                    ));
                    params.push(t.value.clone());
                    params.push(t.value.clone());
                }
                _ => {
                    if t.negate {
                        wheres.push(format!("(p.title NOT LIKE ?{} ESCAPE '\\' AND p.content NOT LIKE ?{} ESCAPE '\\' AND p.path NOT LIKE ?{} ESCAPE '\\')", params.len() + 1, params.len() + 2, params.len() + 3));
                        params.push(like.clone());
                        params.push(like.clone());
                        params.push(like);
                    } else {
                        full_terms.push(t.value.clone());
                    }
                }
            }
        }
        // 全文词：OR 模式时任一命中，否则全部命中
        if !full_terms.is_empty() {
            if or_mode {
                let ors: Vec<String> = full_terms
                    .iter()
                    .map(|term| {
                        params.push(format!("%{}%", Self::like_escape(term)));
                        let n = params.len();
                        format!("(p.title LIKE ?{} ESCAPE '\\' OR p.content LIKE ?{} ESCAPE '\\' OR p.path LIKE ?{} ESCAPE '\\')", n, n, n)
                    })
                    .collect();
                wheres.push(format!("({})", ors.join(" OR ")));
            } else {
                for term in &full_terms {
                    params.push(format!("%{}%", Self::like_escape(term)));
                    let n = params.len();
                    wheres.push(format!("(p.title LIKE ?{} ESCAPE '\\' OR p.content LIKE ?{} ESCAPE '\\' OR p.path LIKE ?{} ESCAPE '\\')", n, n, n));
                }
            }
        }

        let where_sql = if wheres.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", wheres.join(" AND "))
        };
        // 标题命中优先（相关性排序）
        let order_sql = if let Some(term) = full_terms.first() {
            params.push(format!("%{}%", Self::like_escape(term)));
            let n = params.len();
            format!(
                "ORDER BY (CASE WHEN p.title LIKE ?{} ESCAPE '\\' THEN 0 ELSE 1 END), p.updated_at DESC",
                n
            )
        } else {
            "ORDER BY p.updated_at DESC".to_string()
        };
        let sql = format!(
            "SELECT p.path, p.title, p.updated_at, substr(p.content, 1, 200) FROM pages p {} {} LIMIT ?{}",
            where_sql,
            order_sql,
            params.len() + 1
        );
        params.push(limit.to_string());

        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(params.iter()), |r| {
                let path: String = r.get(0)?;
                // 搜索结果一律显示文件名（去掉扩展名），与用户创建的文件名保持一致
                let title = std::path::Path::new(&path)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&path)
                    .to_string();
                Ok(SearchHit {
                    path,
                    title,
                    updated_at: r.get(2)?,
                    snippet: r.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    fn link_pages(conn: &Connection) -> Result<Vec<LinkPage>, String> {
        let mut stmt = conn.prepare("SELECT path, title, content FROM pages ORDER BY path").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok(LinkPage {
            path: r.get(0)?, title: r.get(1)?,
            aliases: crate::storage::frontmatter_list(&r.get::<_, String>(2)?, &["aliases", "alias"]),
        })).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    /// Accepts a path (preferred) or an unambiguous legacy title.
    pub fn backlinks(&self, target: &str) -> Result<Vec<Backlink>, String> {
        let conn = self.conn.lock().unwrap();
        let pages = Self::link_pages(&conn)?;
        let Some(page) = note_links::resolve(&pages, target, "") else { return Ok(Vec::new()); };
        let mut stmt = conn.prepare("SELECT from_path, to_title, context FROM links ORDER BY from_path, position").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        for row in rows {
            let (from, target, context) = row.map_err(|e| e.to_string())?;
            if note_links::resolve(&pages, &target, &from).map(|p| &p.path) == Some(&page.path)
                && seen.insert((from.clone(), context.clone())) {
                let title = pages.iter().find(|p| p.path == from).map(|p| p.title.clone()).unwrap_or_else(|| from.clone());
                out.push(Backlink { from_path: from, from_title: title, context });
            }
        }
        Ok(out)
    }

    pub fn outlinks(&self, from_path: &str) -> Result<Vec<Backlink>, String> {
        let conn = self.conn.lock().unwrap();
        let pages = Self::link_pages(&conn)?;
        let mut stmt = conn.prepare("SELECT to_title, context FROM links WHERE from_path = ?1 ORDER BY position").map_err(|e| e.to_string())?;
        let rows = stmt.query_map(params![from_path], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        for row in rows {
            let (target, context) = row.map_err(|e| e.to_string())?;
            let page = note_links::resolve(&pages, &target, from_path);
            let path = page.map(|p| p.path.clone()).unwrap_or_else(|| target.clone());
            if seen.insert(path.clone()) {
                out.push(Backlink { from_path: path, from_title: page.map(|p| p.title.clone()).unwrap_or(target), context });
            }
        }
        Ok(out)
    }

    /// Suggest exact vault-relative paths so duplicate page titles remain distinct.
    pub fn suggest(&self, query: &str, limit: usize) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().unwrap();
        let pages = Self::link_pages(&conn)?;
        let query = query.to_lowercase();
        Ok(pages.iter().filter(|p| p.path.to_lowercase().contains(&query)
            || p.title.to_lowercase().contains(&query)
            || p.aliases.iter().any(|alias| alias.to_lowercase().contains(&query)))
            .take(limit).map(|p| format!("/{}", note_links::without_extension(&p.path))).collect())
    }

    /// Compute all content changes before touching disk, and preserve destination identity on moves.
    pub fn rename_note(&self, root: &Path, old_path: &str, new_path: &str) -> Result<(), String> {
        let pages = { let conn = self.conn.lock().unwrap(); Self::link_pages(&conn)? };
        let mut edits = Vec::new();
        for page in &pages {
            let original = crate::storage::read_file(root, &page.path)?;
            let updated = note_links::rewrite_links(&original, &page.path, &pages, old_path, new_path);
            if original != updated { edits.push((page.path.clone(), original, updated)); }
        }
        for (path, original, _) in &edits {
            crate::history::save_version(root, path, original)?;
        }
        crate::storage::rename_file(root, old_path, new_path)?;
        for (i, (path, _, updated)) in edits.iter().enumerate() {
            let path = if path == old_path { new_path } else { path };
            if let Err(error) = crate::storage::write_file(root, path, updated) {
                for (prior, original, _) in &edits[..=i] {
                    let prior = if prior == old_path { new_path } else { prior };
                    let _ = crate::storage::write_file(root, prior, original);
                }
                let _ = crate::storage::rename_file(root, new_path, old_path);
                let _ = self.full_index(root);
                return Err(error);
            }
        }
        self.full_index(root)?;
        let _ = crate::history::move_versions(root, old_path, new_path);
        Ok(())
    }

    /// 获取页面元信息
    pub fn page_info(&self, path: &str) -> Result<Option<PageInfo>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT path, title, created_at, updated_at, content FROM pages WHERE path = ?1")
            .map_err(|e| e.to_string())?;
        let mut rows = stmt
            .query_map(params![path], |r| {
                Ok(PageInfo {
                    path: r.get(0)?,
                    title: r.get(1)?,
                    created_at: r.get(2)?,
                    updated_at: r.get(3)?,
                    aliases: crate::storage::frontmatter_list(&r.get::<_, String>(4)?, &["aliases", "alias"]),
                })
            })
            .map_err(|e| e.to_string())?;
        match rows.next() {
            Some(Ok(p)) => Ok(Some(p)),
            Some(Err(e)) => Err(e.to_string()),
            None => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn setup_vault() -> (PathBuf, IndexDb) {
        let dir = std::env::temp_dir().join(format!("fn_idx_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join(".appdata")).unwrap();
        // 三个页面：A 引用 B，B 被 A 引用
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("A.md"), "---\ntitle: 页面A\ntags: [测试]\n---\n\n# 页面A\n这是页面 A 的内容，引用 [[页面B]] 和 [[页面C|别名]]。").unwrap();
        fs::write(dir.join("B.md"), "# 页面B\n这是页面 B，引用 [[页面A]]。").unwrap();
        fs::write(dir.join("C.md"), "# 页面C\n孤立页面。").unwrap();
        let db = IndexDb::open(&dir.join(".appdata/index.db")).unwrap();
        db.full_index(&dir).unwrap();
        (dir, db)
    }

    #[test]
    fn test_full_index_and_list() {
        let (dir, db) = setup_vault();
        let pages = db.list_pages().unwrap();
        assert_eq!(pages.len(), 3);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_backlinks() {
        let (dir, db) = setup_vault();
        // 页面B 被 页面A 引用
        let links = db.backlinks("页面B").unwrap();
        assert!(!links.is_empty());
        assert_eq!(links[0].from_path, "A.md");
        assert!(links[0].context.contains("[[页面B]]"));
        // 页面A 被 页面B 引用
        let links_a = db.backlinks("页面A").unwrap();
        assert_eq!(links_a[0].from_path, "B.md");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_search_chinese() {
        let (dir, db) = setup_vault();
        let hits = db.search("页面A", 10).unwrap();
        assert!(!hits.is_empty());
        assert!(hits.iter().any(|h| h.title == "A"));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_search_syntax() {
        let (dir, db) = setup_vault();
        // title: 前缀
        let hits = db.search("title:页面B", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].title, "B");
        // tag: 前缀（页面A 带测试标签）
        let hits = db.search("tag:测试", 10).unwrap();
        assert!(hits.iter().any(|h| h.title == "A"));
        // path: 前缀
        let hits = db.search("path:A.md", 10).unwrap();
        assert!(hits.iter().any(|h| h.title == "A"));
        // 排除（A.md 和 B.md 内容/标题都含 页面B，故只剩 C.md）
        let hits = db.search("-页面B", 10).unwrap();
        assert!(!hits.iter().any(|h| h.title == "B"));
        assert!(!hits.iter().any(|h| h.title == "A"));
        assert!(hits.iter().any(|h| h.title == "C"));
        // OR（A.md 内容同时含 页面B 和 页面C，故 3 条全命中）
        let hits = db.search("页面B OR 页面C", 10).unwrap();
        assert_eq!(hits.len(), 3);
        // date: 语法（页面 updated_at 为当前时间）
        let hits = db.search("date:>1970-01-01", 10).unwrap();
        assert_eq!(hits.len(), 3);
        let hits = db.search("date:<2000-01-01", 10).unwrap();
        assert_eq!(hits.len(), 0);
        // 引号精确短语（"页面 A 的内容" 含空格整体匹配 A.md）
        let hits = db.search("\"页面 A 的内容\"", 10).unwrap();
        assert!(hits.iter().any(|h| h.title == "A"));
        // 正则 re:（^页面 开头匹配）
        let hits = db.search("re:^页面[ABC]", 10).unwrap();
        assert_eq!(hits.len(), 3);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_suggest() {
        let (dir, db) = setup_vault();
        let s = db.suggest("页面", 10).unwrap();
        assert_eq!(s.len(), 3);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn test_incremental_index_file() {
        let (dir, db) = setup_vault();
        // 新增 D 页面引用 页面A
        fs::write(dir.join("D.md"), "# 页面D\n引用 [[页面A]]").unwrap();
        db.index_file(&dir, "D.md").unwrap();
        let links = db.backlinks("页面A").unwrap();
        assert!(links.iter().any(|l| l.from_path == "D.md"));
        // 删除 D
        fs::remove_file(dir.join("D.md")).unwrap();
        db.index_file(&dir, "D.md").unwrap();
        let links = db.backlinks("页面A").unwrap();
        assert!(!links.iter().any(|l| l.from_path == "D.md"));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn probe_connect_by_filename() {
        // 模拟用户 vault：frontmatter 标题(8.3) 与文件名(金砖（鸿蒙）) 不一致，
        // 手动连线追加 [[Vue]]（按文件名）应正确建立图谱边、不产生死链、backlinks 可查
        let dir = std::env::temp_dir().join(format!("fn_probe_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join(".appdata")).unwrap();
        fs::write(dir.join("金砖（鸿蒙）.md"), "---\ntitle: 8.3\ntags: []\n---\n\n# 金砖（鸿蒙）\n内容").unwrap();
        fs::write(dir.join("Vue.md"), "# Vue\n内容").unwrap();
        let db = IndexDb::open(&dir.join(".appdata/index.db")).unwrap();
        db.full_index(&dir).unwrap();
        // 前端连线：在 金砖（鸿蒙）.md 末尾追加 [[Vue]]
        let raw = fs::read_to_string(dir.join("金砖（鸿蒙）.md")).unwrap();
        let appended = format!("{}\n\n[[Vue]]\n", raw.trim_end());
        fs::write(dir.join("金砖（鸿蒙）.md"), appended).unwrap();
        db.index_file(&dir, "金砖（鸿蒙）.md").unwrap();
        let g = db.graph_data().unwrap();
        assert!(g.edges.iter().any(|e| e.to == "Vue.md"), "应产生到 Vue.md 的边");
        assert!(!g.dead_links.iter().any(|d| d == "Vue"), "Vue 不应是死链");
        let bl = db.backlinks("Vue").unwrap();
        assert!(bl.iter().any(|b| b.from_path == "金砖（鸿蒙）.md"));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn probe_real_vault_graph() {
        // 只读：对用户真实 vault 跑 graph_data / search / backlinks，确认后端无 panic
        let vault = std::env::var("FN_PROBE").unwrap_or_default();
        if vault.is_empty() {
            eprintln!("[probe_real_vault_graph] SKIP (无 FN_PROBE)");
            return;
        }
        let root = std::path::Path::new(&vault);
        let db = IndexDb::open(&root.join(".appdata/index.db")).unwrap();
        let g = db.graph_data().unwrap();
        eprintln!("[probe_real_vault_graph] nodes={} edges={} dead={}", g.nodes.len(), g.edges.len(), g.dead_links.len());
        for e in &g.edges {
            eprintln!("  edge: {} -> {}", e.from, e.to);
        }
        for t in ["Vue", "8.3", "金砖（鸿蒙）", "Vue.md"] {
            match db.backlinks(t) {
                Ok(bl) => eprintln!("  backlinks({}) -> {} 条", t, bl.len()),
                Err(err) => eprintln!("  backlinks({}) -> ERR {}", t, err),
            }
        }
        match db.outlinks("金砖（鸿蒙）.md") {
            Ok(ol) => {
                eprintln!("  outlinks(金砖（鸿蒙）.md) -> {} 条", ol.len());
                for b in &ol {
                    eprintln!("    - {} | {} | ctx={}", b.from_path, b.from_title, b.context.chars().take(20).collect::<String>());
                }
            }
            Err(err) => eprintln!("  outlinks ERR {}", err),
        }
        let hits = db.search("金砖", 10).unwrap();
        eprintln!("[probe_real_vault_graph] search 金砖 → {} 条", hits.len());
    }
}

/// 知识图谱数据
#[derive(Serialize, Clone, Debug)]
pub struct GraphNode {
    pub id: String,
    pub title: String,
    pub path: String,
    pub in_count: i64,
    pub out_count: i64,
    pub tags: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct GraphEdge {
    pub from: String,
    pub to: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct GraphData {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub dead_links: Vec<String>,
}

impl IndexDb {
    pub fn graph_data(&self) -> Result<GraphData, String> {
        let conn = self.conn.lock().unwrap();
        let pages = Self::link_pages(&conn)?;
        let mut edges = Vec::new();
        let mut seen = HashSet::new();
        let mut dead = HashSet::new();
        let mut stmt = conn.prepare("SELECT from_path, to_title FROM links ORDER BY from_path, position").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(|e| e.to_string())?;
        for row in rows {
            let (from, target) = row.map_err(|e| e.to_string())?;
            if let Some(page) = note_links::resolve(&pages, &target, &from) {
                if seen.insert((from.clone(), page.path.clone())) { edges.push(GraphEdge { from, to: page.path.clone() }); }
            } else { dead.insert(target); }
        }
        let mut nodes = Vec::new();
        for page in pages {
            let mut tags_stmt = conn.prepare("SELECT tag_name FROM tags WHERE page_path = ?1").map_err(|e| e.to_string())?;
            let tags = tags_stmt.query_map(params![page.path], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
            nodes.push(GraphNode {
                id: page.path.clone(), title: page.title,
                in_count: edges.iter().filter(|e| e.to == page.path).count() as i64,
                out_count: edges.iter().filter(|e| e.from == page.path).count() as i64,
                path: page.path, tags,
            });
        }
        let mut dead_links: Vec<_> = dead.into_iter().collect();
        dead_links.sort();
        Ok(GraphData { nodes, edges, dead_links })
    }
}
