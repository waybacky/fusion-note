import { invoke } from "@tauri-apps/api/core";

export interface FileNode {
  name: string;
  path: string;
  kind: "folder" | "file";
  ext: string;
  children: FileNode[];
}

export interface PageInfo {
  path: string;
  title: string;
  created_at: string;
  updated_at: string;
  aliases?: string[];
}

export interface Backlink {
  from_path: string;
  from_title: string;
  context: string;
}

export interface SearchHit {
  path: string;
  title: string;
  snippet: string;
  updated_at: string;
}

export interface GraphNode {
  id: string;
  title: string;
  path: string;
  in_count: number;
  out_count: number;
  tags: string[];
}

export interface GraphEdge {
  from: string;
  to: string;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  dead_links: string[];
}

/** 本机协作服务端状态 */
export interface ServerStatus {
  running: boolean;
  port: number;
  ips: string[];
}

export const api = {
  vaultCreate: (path: string) => invoke<FileNode[]>("vault_create", { path }),
  vaultOpen: (path: string) => invoke<FileNode[]>("vault_open", { path }),
  vaultTree: () => invoke<FileNode[]>("vault_tree"),
  fileRead: (relPath: string) => invoke<string>("file_read", { relPath }),
  fileSave: (relPath: string, content: string) =>
    invoke<void>("file_save", { relPath, content }),
  noteCreate: (title: string, folder?: string) =>
    invoke<string>("note_create", { title, folder }),
  noteRename: (oldRel: string, newRel: string) =>
    invoke<void>("note_rename", { oldRel, newRel }),
  noteDelete: (relPath: string) => invoke<void>("note_delete", { relPath }),
  trashList: () => invoke<TrashItem[]>("trash_list"),
  trashRestore: (id: string) => invoke<string>("trash_restore", { id }),
  trashClear: () => invoke<number>("trash_clear"),
  trashDelete: (id: string) => invoke<void>("trash_delete", { id }),
  notesList: () => invoke<PageInfo[]>("notes_list"),
  search: (query: string, limit?: number) =>
    invoke<SearchHit[]>("search", { query, limit }),
  backlinks: (title: string) => invoke<Backlink[]>("backlinks", { title }),
  linksOut: (path: string) => invoke<Backlink[]>("links_out", { path }),
  linkSuggest: (query: string, limit?: number) =>
    invoke<string[]>("link_suggest", { query, limit }),
  pageInfo: (path: string) => invoke<PageInfo | null>("page_info", { path }),
  graphData: () => invoke<GraphData>("graph_data"),
  serverStatus: () => invoke<ServerStatus>("server_status"),
  serverStart: () => invoke<ServerStatus>("server_start"),
  serverStop: () => invoke<ServerStatus>("server_stop"),
  templatesList: () => invoke<string[]>("templates_list"),
  templateRead: (name: string) => invoke<string>("template_read", { name }),
  pluginsList: () => invoke<PluginInfo[]>("plugins_list"),
  pluginReadTheme: (dir: string, filename: string) =>
    invoke<string>("plugin_read_theme", { dir, filename }),
  pluginReadScript: (dir: string, filename: string) =>
    invoke<string>("plugin_read_script", { dir, filename }),
  syncConfigGet: () => invoke<SyncConfig>("sync_config_get"),
  syncConfigSave: (config: SyncConfig) => invoke<void>("sync_config_save", { config }),
  syncTest: (config: SyncConfig) => invoke<SyncResult>("sync_test", { config }),
  syncPush: (config: SyncConfig) => invoke<SyncResult>("sync_push", { config }),
  syncPull: (config: SyncConfig) => invoke<SyncResult>("sync_pull", { config }),
  historyList: (relPath: string) => invoke<VersionInfo[]>("history_list", { relPath }),
  historyRead: (relPath: string, timestamp: string) =>
    invoke<string>("history_read", { relPath, timestamp }),
  historyRestore: (relPath: string, timestamp: string) =>
    invoke<void>("history_restore", { relPath, timestamp }),
  fileImport: (source: string, kind: string) =>
    invoke<{ path: string; dataUrl: string; mime: string; size: number }>("file_import", {
      source,
      kind,
    }),
  tagRemove: (tag: string) => invoke<number>("tag_remove", { tag }),
};

export interface SyncConfig {
  url: string;
  username: string;
  password: string;
  last_sync: string;
  encrypt: boolean;
  encrypt_password: string;
}

export interface SyncResult {
  ok: boolean;
  message: string;
}

export interface VersionInfo {
  timestamp: string;
  time_label: string;
}

export interface TrashItem {
  id: string;
  original_path: string;
  deleted_at: string;
  display_name: string;
}

export interface PluginCommandDef {
  id: string;
  title: string;
  action: string;
  text?: string;
}

export interface PluginManifest {
  name: string;
  version: string;
  description: string;
  author: string;
  kind: string;
  theme_css: string | null;
  /** 可选：沙箱脚本文件名（如 worker.js），在 Web Worker 中隔离执行 */
  script: string | null;
  commands: PluginCommandDef[];
}

export interface PluginInfo {
  dir: string;
  manifest: PluginManifest;
}
