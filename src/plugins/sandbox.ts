/**
 * 插件 Worker 沙箱：把插件 JS 放进 Web Worker 执行，隔离 DOM 与主线程，
 * 仅暴露受限 API（通过消息往返调用主线程能力）。
 */
import { useVaultStore } from "../store/vault";
import { api } from "../api";

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

/** 注入到 Worker 的运行时：定义 onmessage 分发、受限 API 对象 __fn */
const WORKER_RUNTIME = `
self.__seq = 0;
self.__pending = new Map();
var callApi = function (fn, args) {
  return new Promise(function (res, rej) {
    var id = ++self.__seq;
    self.__pending.set(id, { res: res, rej: rej });
    self.postMessage({ type: "call", fn: fn, args: args, reqId: id });
  });
};
self.__fn = {
  getCurrentNote: function () { return callApi("getCurrentNote", []); },
  getVaultFiles: function () { return callApi("getVaultFiles", []); },
  insertText: function (t) { return callApi("insertText", [t]); },
  openNote: function (t) { return callApi("openNote", [t]); },
  createNote: function (t) { return callApi("createNote", [t]); },
  search: function (q) { return callApi("search", [q]); },
  notify: function (title, body) { return callApi("notify", [title, body]); }
};
self.onmessage = function (e) {
  var d = e.data;
  if (d.type === "call-result") {
    var p = self.__pending.get(d.reqId);
    if (!p) return;
    self.__pending.delete(d.reqId);
    if (d.ok) { p.res(d.result); } else { p.rej(new Error(d.error)); }
  } else if (d.type === "run") {
    (async function () {
      try {
        var result = await self.runCommand(d.commandId, d.args, self.__fn);
        self.postMessage({ type: "run-result", reqId: d.reqId, ok: true, result: result });
      } catch (err) {
        self.postMessage({ type: "run-result", reqId: d.reqId, ok: false, error: String((err && err.message) || err) });
      }
    })();
  }
};
`;

const sandboxes = new Map<string, PluginSandbox>();

export class PluginSandbox {
  readonly dir: string;
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, Pending>();

  constructor(dir: string, userCode: string) {
    this.dir = dir;
    const blob = new Blob([WORKER_RUNTIME, "\n", userCode], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    this.worker = new Worker(url);
    this.worker.onmessage = (e) => this.onMessage(e.data);
  }

  private onMessage(d: any) {
    if (d.type === "call") {
      this.handleApi(d.fn, d.args || []).then(
        (result) => this.worker.postMessage({ type: "call-result", reqId: d.reqId, ok: true, result }),
        (err) => this.worker.postMessage({ type: "call-result", reqId: d.reqId, ok: false, error: String(err) })
      );
    } else if (d.type === "run-result") {
      const p = this.pending.get(d.reqId);
      if (!p) return;
      this.pending.delete(d.reqId);
      if (d.ok) p.resolve(d.result);
      else p.reject(new Error(d.error || "插件命令执行失败"));
    }
  }

  /** 主线程实现的受限 API */
  private async handleApi(fn: string, args: unknown[]): Promise<unknown> {
    switch (fn) {
      case "getCurrentNote": {
        const s = useVaultStore.getState();
        return { title: s.currentTitle, path: s.currentPath };
      }
      case "getVaultFiles":
        return api.vaultTree();
      case "insertText":
        window.dispatchEvent(new CustomEvent("fn-insert-text", { detail: String(args[0] ?? "") }));
        return { ok: true };
      case "openNote":
        window.dispatchEvent(new CustomEvent("fn-open-note-title", { detail: String(args[0] ?? "") }));
        return { ok: true };
      case "createNote": {
        const title = String(args[0] ?? "");
        const path = await useVaultStore.getState().createNote(title);
        return { path };
      }
      case "search": {
        const r = await api.search(String(args[0] ?? ""));
        return r;
      }
      case "notify":
        notify(String(args[0] ?? ""), String(args[1] ?? ""));
        return { ok: true };
      default:
        throw new Error("未知沙箱 API: " + fn);
    }
  }

  runCommand(commandId: string, args?: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const reqId = ++this.seq;
      this.pending.set(reqId, { resolve, reject });
      this.worker.postMessage({ type: "run", commandId, args: args ?? {} });
      setTimeout(() => {
        if (this.pending.has(reqId)) {
          this.pending.delete(reqId);
          reject(new Error("插件命令执行超时（10 秒）"));
        }
      }, 10000);
    });
  }

  destroy() {
    this.worker.terminate();
    this.pending.clear();
  }
}

export function getSandbox(dir: string): PluginSandbox | undefined {
  return sandboxes.get(dir);
}

export function registerSandbox(dir: string, userCode: string): PluginSandbox {
  sandboxes.get(dir)?.destroy();
  const sb = new PluginSandbox(dir, userCode);
  sandboxes.set(dir, sb);
  return sb;
}

export function destroySandbox(dir: string) {
  sandboxes.get(dir)?.destroy();
  sandboxes.delete(dir);
}

export function destroyAllSandboxes() {
  sandboxes.forEach((s) => s.destroy());
  sandboxes.clear();
}

/** 桌面通知（有授权时）+ 应用内 toast 兜底 */
export function notify(title: string, body: string) {
  try {
    if ("Notification" in window) {
      if (Notification.permission === "granted") {
        new Notification(title, { body });
      } else if (Notification.permission !== "denied") {
        Notification.requestPermission().then((p) => {
          if (p === "granted") new Notification(title, { body });
        });
      }
    }
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent("fn-toast", { detail: `${title}${body ? "：" + body : ""}` }));
}

/** 应用启动时恢复已启用插件的沙箱（无需打开插件管理） */
export async function initEnabledSandboxes() {
  try {
    const key = "fn-plugin-enabled";
    const enabled: string[] = JSON.parse(localStorage.getItem(key) || "[]");
    if (enabled.length === 0) return;
    const plugins = await api.pluginsList();
    for (const p of plugins) {
      if (!enabled.includes(p.dir)) continue;
      const script = p.manifest.script;
      if (!script) continue;
      try {
        const code = await api.pluginReadScript(p.dir, script);
        registerSandbox(p.dir, code);
      } catch {
        /* 单个插件加载失败不阻塞 */
      }
    }
  } catch {
    /* ignore */
  }
}
