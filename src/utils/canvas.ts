import { api } from "../api";

export type CanvasNodeType = "note" | "sticky" | "image" | "link" | "canvas";

export interface CanvasNode {
  id: string;
  type: CanvasNodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  content: string;
  color?: string;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  color?: string;
  label?: string;
}

export interface CanvasData {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export const STICKY_COLORS = ["#ffe9a8", "#ffd1d1", "#c8f0c8", "#cfe0ff", "#e8d5ff"];

export function uid(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function isCanvasPath(path: string): boolean {
  return path.startsWith("canvas/") && path.endsWith(".canvas.json");
}

export function createDefaultCanvas(): CanvasData {
  return { nodes: [], edges: [] };
}

export async function loadCanvas(path: string): Promise<CanvasData> {
  const raw = await api.fileRead(path);
  const data = JSON.parse(raw) as CanvasData;
  return { nodes: data.nodes ?? [], edges: data.edges ?? [] };
}

export async function saveCanvas(path: string, data: CanvasData): Promise<void> {
  await api.fileSave(path, JSON.stringify(data, null, 2));
}

export async function createCanvas(name: string): Promise<string> {
  const safeName = name.replace(/[\\/:*?"<>|]/g, " ").trim() || "未命名画布";
  let path = `canvas/${safeName}.canvas.json`;
  let i = 1;
  while (true) {
    try {
      await api.fileRead(path);
      path = `canvas/${safeName} (${i}).canvas.json`;
      i++;
    } catch {
      break;
    }
  }
  await api.fileSave(path, JSON.stringify(createDefaultCanvas(), null, 2));
  return path;
}
