import { Component, ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * 错误边界：捕获渲染错误并显示，避免整页白屏；
 * 同时把错误详情写入 localStorage，便于后续诊断。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: unknown) {
    const msg = String(error?.message ?? error);
    const stack = String(error?.stack ?? "");
    try {
      const prev = JSON.parse(localStorage.getItem("fn-last-error") || "[]");
      prev.push({
        at: new Date().toISOString(),
        message: msg,
        stack,
        info: String(info ?? ""),
      });
      localStorage.setItem("fn-last-error", JSON.stringify(prev.slice(-5)));
    } catch {
      /* ignore */
    }
    // 上报到 vault/.appdata/error.log（诊断用，失败不影响界面）
    try {
      import("@tauri-apps/api/core").then(({ invoke }) =>
        invoke("log_error", { msg, stack }).catch(() => {})
      );
    } catch {
      /* ignore */
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, fontFamily: "sans-serif" }}>
          <h3 style={{ color: "#e05252" }}>界面出错了（错误已记录）</h3>
          <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, color: "#555" }}>
            {String(this.state.error?.message ?? this.state.error)}
            {"\n\n"}
            {String(this.state.error?.stack ?? "")}
          </pre>
          <button onClick={() => this.setState({ error: null })}>尝试恢复</button>
        </div>
      );
    }
    return this.props.children;
  }
}
