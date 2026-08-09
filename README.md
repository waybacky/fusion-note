# Fusion Note

> 功能对照和目前尚未覆盖的能力见 [FEATURE_AUDIT.md](FEATURE_AUDIT.md)。

融合 **Notion** 的结构化编辑与 **Obsidian** 的双向链接知识网络，本地优先的桌面笔记软件。

基于 Tauri 2 + React 19 + TypeScript + TipTap（ProseMirror）+ SQLite（FTS5）。

## 快速开始

```bash
# 依赖
npm install

# 开发模式（热重载）
npm run tauri dev

# 构建安装包
npm run tauri build

# 构建可直接运行的 Windows 程序（不制作安装包）
npm run tauri build -- --no-bundle
```

用于交付的程序必须由 Tauri CLI 的 `build` 命令生成，它会把 `dist/` 内的前端资源打进程序。单独执行 `cargo build --release` 不等同于正式打包，产物可能仍连接开发服务器。

`node_modules/` 是开发依赖，`dist/` 和 `src-tauri/target/` 是可重新生成的构建产物。清理磁盘时可删除构建产物；请保留 `server/data/`，其中存放协作服务的账号和文档。`server/data/` 已加入 Git 忽略规则，避免把运行数据当作源码提交。

## 多平台构建（Windows / Linux / macOS）

本项目是 Tauri 跨平台应用，**代码只有一套**，各平台共用同一份源码，修改后在各平台重新构建即可。

### 在对应系统上直接构建

```bash
npm install
npm run tauri build   # 生成当前系统的安装包
```

- **Windows**：产出 `.exe` / `.msi` 安装包
- **Linux**：产出 `.deb` / `.AppImage` / `.rpm` 安装包

### Linux 构建所需系统依赖（Ubuntu/Debian）

```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  build-essential \
  curl wget file \
  libxdo-dev \
  libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev
```

### 自动构建（GitHub Actions，推荐）

仓库已内置 `.github/workflows/build.yml`：把项目推送到 GitHub 后，每次 `push` 到 `main`/`master` 分支（或手动触发），会在 **ubuntu-22.04** 和 **windows-latest** 两个环境自动构建，产出安装包作为构建产物（Actions 页面可下载）：

1. 把项目推送到 GitHub 仓库（需要先安装 git 并 `git init` + 推送）
2. 打开仓库 **Actions** 标签 → 选择「构建（Windows + Linux）」→ 可手动 Run workflow
3. 构建完成后在 workflow 运行页的 **Artifacts** 下载对应平台的安装包

> 注：本机开发调试用 `npm run tauri dev`；安装版请在所有功能完善后再打包分发。


首次使用：欢迎页点击「创建新库」选择任意文件夹作为笔记库（Vault），软件会创建标准目录结构：

```
Vault/
├── assets/          # 附件（images / files）
├── templates/       # 模板（.md 文件，含 {{变量}}）
├── plugins/         # 插件（含 manifest.json）
├── canvas/          # 画布数据（.canvas.json）
├── databases/       # 数据库数据（.json）
├── .appdata/        # 应用数据（SQLite 索引、版本历史、同步配置）
└── .trash/          # 回收站
```

## 功能总览

### 编辑器（块编辑器）
- 块类型：段落、H1-H6、无序/有序/任务列表、引用、代码块、表格、分割线、图片、高亮
- 斜杠命令：输入 `/` 弹出块类型菜单（支持搜索过滤）
- Markdown 快捷键：`# ` `- ` `[] ` `> ` ` ``` ` `1. ` 自动转换
- 标题快捷键：`Ctrl+Shift+1~6`
- 所有内容以标准 Markdown 存储（YAML Front Matter + 正文），兼容 Obsidian

### 双向链接与知识图谱
- 输入 `[[` 触发页面搜索补全（含"创建新页面"）
- 点击链接跳转；每页底部面板显示反向链接（含上下文）
- 知识图谱：全局/局部模式、力导向布局、拖拽缩放、悬停高亮、孤立节点开关

### 数据库视图系统
- 五种视图：表格 / 看板（拖拽分组）/ 日历 / 画廊 / 列表
- 九种字段类型：文本、多行文本、数字、单选、多选、日期、复选框、网址、邮箱
- 命名视图、多条件筛选（AND/OR）、多级字段排序、字段管理（增删改、选项编辑）

### 画布（Canvas）
- 无限画布：滚轮缩放（以鼠标为中心）、空白拖拽平移
- 卡片：笔记 / 便签（彩色）/ 图片 / 链接；连线（卡片边点拖出）
- 双击空白加便签、框选、Delete 删除、Ctrl 缩放

### 全局搜索
- 搜索语法：`title:` `tag:` `path:`、`-` 排除、`OR`、多词 AND
- 结果高亮匹配词、搜索历史（最近 20 条）
- 侧栏标签系统：点击标签按 `tag:` 搜索

### 模板系统
- `templates/` 目录自动发现模板
- 变量替换：`{{date}}` `{{time}}` `{{title}}` `{{yesterday}}` `{{tomorrow}}` `{{weekday}}` `{{random}}` 及 `{{date:YYYY-MM-DD}}`
- 每日笔记：一键创建今日日记

### 插件系统（声明式）
`plugins/<name>/manifest.json` 声明插件：

```json
{
  "name": "我的主题",
  "version": "0.1.0",
  "description": "暖色主题",
  "author": "me",
  "type": "theme",
  "themeCss": "theme.css"
}
```

- 主题插件：启用后注入 CSS（可覆盖设计变量）
- 命令插件：`commands` 数组（`insert_text` / `open_url` / `run_search`），自动并入命令面板（Ctrl+Shift+P）

### 云同步（WebDAV）
- 打包全部笔记为 zip 快照，支持任意 WebDAV 服务器（Nextcloud / 坚果云 / 自建）
- 拉取按修改时间合并；远端较新覆盖（本地旧版备份到 `.trash`），本地较新保留
- 配置保存在 `.appdata/sync.json`（本地）

### 实时协作（服务端扩展）
启动协作服务端（需 Node.js）：

```bash
cd server
npm install
node server.js        # 默认端口 8765，账号 admin / admin123
```

- 桌面端「命令面板 → 协作设置」填写服务器地址登录
- 登录后打开笔记自动进入协作：多人实时编辑、彩色远程光标、在线用户面板、状态栏连接指示
- 同步策略：内容全量同步（last-write-wins，冲突时后保存方生效），本地版本历史兜底
- 服务端数据持久化于 `server/data/`（token 认证，重启后需重新登录）

### 数据库增强
- 公式字段：`{字段名}` 引用 + 数字/字符串运算
- 关联字段：关联其他数据库条目（多选）
- 汇总字段：基于关联聚合（计数/求和/平均）
- 创建时间/编辑时间自动属性（只读）
- 页面中嵌入数据库：输入 `!db:databases/xxx.json` 或斜杠命令「嵌入数据库」

### 版本历史
- 每次保存自动记录前一个版本（最多 30 份）
- 右侧面板「历史」Tab：预览任意版本、一键恢复

### UI
- 命令面板（Ctrl+Shift+P）、亮/暗主题、右侧面板（反向链接/大纲/历史）
- 大纲点击跳转、多标签页、笔记 YAML 属性编辑及失败草稿恢复

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| Ctrl+P | 聚焦搜索 |
| Ctrl+Shift+P | 命令面板 |
| Ctrl+B / Ctrl+I | 加粗 / 斜体 |
| Ctrl+Shift+1~6 | 标题 1-6 |
| Ctrl+Z / Ctrl+Shift+Z | 撤销 / 重做 |
| Delete | 画布中删除选中 |

## 技术架构

```
src-tauri/            # Rust 后端
├── src/lib.rs        # Tauri commands（30+ 个）
├── src/storage.rs    # Vault 文件系统操作
├── src/index.rs      # SQLite 索引（pages/links/tags + FTS5）
├── src/watcher.rs    # 文件监听增量索引
├── src/sync.rs       # WebDAV 同步
└── src/history.rs    # 版本历史

src/                  # React 前端
├── editor/           # TipTap 扩展（斜杠命令、[[链接]]、Markdown 序列化）
├── components/       # 编辑器/图谱/数据库/画布/插件/同步/模板
├── store/            # Zustand（vault / ui）
└── utils/            # markdown / template / database / canvas
```

测试：在 `src-tauri/` 运行 `cargo test --locked`；在项目根目录运行 `node --experimental-strip-types --test tests/*.test.mjs`。协作服务的独立测试为 `node server/test-collab.js`。

### 沙箱插件（Worker 隔离执行）

插件 manifest 可声明 `"script": "worker.js"`，该脚本在 **Web Worker 沙箱**中运行：无 DOM、无主线程访问，只能通过受限 API 与主线程通信。示例：

```json
// plugins/hello-worker/manifest.json
{
  "name": "沙箱示例",
  "version": "1.0.0",
  "description": "在 Worker 中执行的命令插件",
  "author": "you",
  "kind": "commands",
  "theme_css": null,
  "script": "worker.js",
  "commands": [{ "id": "hello", "title": "沙箱：问候当前笔记", "action": "sandbox" }]
}
```

```js
// plugins/hello-worker/worker.js —— 必须定义 self.runCommand(commandId, args, fn)
self.runCommand = async (commandId, args, fn) => {
  if (commandId === "hello") {
    const note = await fn.getCurrentNote();   // { title, path }
    fn.notify("沙箱插件", "正在处理：" + note.title);
    return "你好，来自沙箱！当前笔记：" + note.title;
  }
  return "未知命令";
};
```

受限 API：`getCurrentNote` / `getVaultFiles` / `insertText(text)` / `openNote(title)` / `createNote(title)` / `search(query)` / `notify(title, body)`。命令返回结果会以 toast 显示。

## 路线图（文档第 13 章对应）

- ✅ 第一阶段：块编辑器 + 本地文件存储 + 双向链接
- ✅ 第二阶段：知识图谱 + 全局搜索 + 模板系统 + UI 完善
- ✅ 第三阶段：数据库视图 + 画布 + 插件系统
- ✅ 第四阶段：同步（WebDAV）+ 版本历史
- ✅ 增强轮：块拖拽、画布撤销/层级、表格分组、图谱悬停预览、多标签页、公式/关联/汇总字段、数据库嵌入、块模板、date: 搜索、实时协作服务端（Node.js + WebSocket + 多人光标）
- ✅ 长尾轮：图谱死链检测/三布局/位置保存/标签过滤、画布复制粘贴/迷你地图/嵌套画布、本地图片上传、视频/网页嵌入块、搜索引号/正则语法、模板条件循环、数据库人员/文件字段与条目模板、自动备份、同步内容合并优化、专注模式、快捷键参考、协作评论
- ✅ 基础设施轮：附件拖拽上传、全局快捷键自定义、相关页面推荐、同步端到端加密（AES-256-GCM）、图谱 canvas 性能模式（万级节点）、插件 Worker 沙箱（受限 API）、协作三级权限（admin/编辑/只读）+ 用户管理 + 桌面通知
