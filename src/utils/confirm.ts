/**
 * 确认对话框：优先使用 Tauri 原生对话框（WebView 的 window.confirm 不生效），
 * 失败时回退 window.confirm。
 */
export async function confirmDialog(message: string): Promise<boolean> {
  try {
    const { confirm } = await import("@tauri-apps/plugin-dialog");
    return await confirm(message, { title: "Fusion Note", kind: "warning" });
  } catch {
    return window.confirm(message);
  }
}
