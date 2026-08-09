import { api } from "../api";
import { DatabaseData, createDefaultDatabase } from "../components/database/types";

const DB_DIR = "databases";

export function isDatabasePath(path: string): boolean {
  return path.startsWith(`${DB_DIR}/`) && path.endsWith(".json");
}

export function databaseNameFromPath(path: string): string {
  const base = path.split("/").pop() ?? "未命名";
  return base.replace(/\.json$/, "");
}

/** 读取数据库 */
export async function loadDatabase(path: string): Promise<DatabaseData> {
  const raw = await api.fileRead(path);
  const data = JSON.parse(raw) as DatabaseData;
  return {
    ...createDefaultDatabase(data.name ?? databaseNameFromPath(path)),
    ...data,
    filters: data.filters ?? [],
  };
}

/** 保存数据库（JSON 美化） */
export async function saveDatabase(path: string, data: DatabaseData): Promise<void> {
  await api.fileSave(path, JSON.stringify(data, null, 2));
}

/** 新建数据库文件，返回相对路径 */
export async function createDatabase(name: string): Promise<string> {
  const safeName = name.replace(/[\\/:*?"<>|]/g, " ").trim() || "未命名数据库";
  let path = `${DB_DIR}/${safeName}.json`;
  // 重名处理
  let i = 1;
  while (true) {
    try {
      await api.fileRead(path);
      path = `${DB_DIR}/${safeName} (${i}).json`;
      i++;
    } catch {
      break;
    }
  }
  await api.fileSave(path, JSON.stringify(createDefaultDatabase(safeName), null, 2));
  return path;
}
