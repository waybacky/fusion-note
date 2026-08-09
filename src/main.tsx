import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import ErrorBoundary from "./components/ErrorBoundary";
import { invoke } from "@tauri-apps/api/core";
import "./styles.css";

// 前端错误上报：写入 vault/.appdata/error.log 便于诊断
function reportError(msg: string, stack: string) {
  try {
    invoke("log_error", { msg, stack: stack || msg }).catch(() => {
      /* 上报失败不影响界面 */
    });
  } catch {
    /* ignore */
  }
}

// 全局错误捕获（渲染外错误，如事件处理器/异步）：记录到本地便于诊断
window.addEventListener("error", (e) => {
  reportError(String(e.message ?? e.error?.message ?? ""), String(e.error?.stack ?? ""));
});
window.addEventListener("unhandledrejection", (e) => {
  reportError(
    String((e.reason as Error)?.message ?? e.reason ?? ""),
    String((e.reason as Error)?.stack ?? "")
  );
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
