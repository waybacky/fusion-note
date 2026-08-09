import { useEffect, useMemo, useState } from "react";
import { Puzzle, X, Power, PowerOff, Palette, Command, Shield } from "lucide-react";
import { api } from "../api";
import { registerSandbox, destroySandbox, getSandbox } from "../plugins/sandbox";

export interface PluginManifest {
  name: string;
  version: string;
  description: string;
  author: string;
  kind: string;
  theme_css: string | null;
  /** 可选：沙箱脚本文件名（如 worker.js），在 Web Worker 中隔离执行 */
  script: string | null;
  commands: { id: string; title: string; action: string; text?: string }[];
}

export interface PluginInfo {
  dir: string;
  manifest: PluginManifest;
}

interface Props {
  onClose: () => void;
  /** 内嵌模式：不带遮罩，用于设置面板内页面切换 */
  embedded?: boolean;
}

const ENABLED_KEY = "fn-plugin-enabled";

function getEnabled(): string[] {
  try {
    return JSON.parse(localStorage.getItem(ENABLED_KEY) || "[]");
  } catch {
    return [];
  }
}

/**
 * 插件管理弹窗：列出插件、启用/禁用、主题应用、命令注册
 */
export default function PluginManager({ onClose, embedded }: Props) {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [enabled, setEnabled] = useState<string[]>(getEnabled());
  const [applying, setApplying] = useState<string | null>(null);

  useEffect(() => {
    api.pluginsList().then(setPlugins).catch(() => setPlugins([]));
  }, []);

  const applyTheme = async (dir: string, cssFile: string | null) => {
    if (!cssFile) return;
    setApplying(dir);
    try {
      const css = await api.pluginReadTheme(dir, cssFile);
      window.dispatchEvent(new CustomEvent("fn-plugin-theme", { detail: css }));
    } finally {
      setApplying(null);
    }
  };

  const toggle = async (dir: string, p: PluginInfo) => {
    const next = enabled.includes(dir)
      ? enabled.filter((d) => d !== dir)
      : [...enabled, dir];
    setEnabled(next);
    localStorage.setItem(ENABLED_KEY, JSON.stringify(next));

    if (next.includes(dir)) {
      // 启用：应用主题 + 注册命令 + 加载沙箱脚本
      if (p.manifest.theme_css) {
        await applyTheme(dir, p.manifest.theme_css);
      }
      if (p.manifest.script) {
        try {
          const code = await api.pluginReadScript(dir, p.manifest.script);
          registerSandbox(dir, code);
        } catch (err) {
          window.dispatchEvent(new CustomEvent("fn-toast", { detail: `沙箱加载失败：${err}` }));
        }
      }
    } else {
      // 禁用：销毁沙箱 + 移除该插件主题（若其他启用插件有主题则重新应用第一个）
      destroySandbox(dir);
      const otherTheme = plugins?.find(
        (x) => x.dir !== dir && next.includes(x.dir) && x.manifest.theme_css
      );
      if (otherTheme) {
        await applyTheme(otherTheme.dir, otherTheme.manifest.theme_css!);
      } else {
        window.dispatchEvent(new CustomEvent("fn-plugin-theme", { detail: null }));
      }
    }
    // 重新聚合命令
    const cmds = (plugins ?? [])
      .filter((x) => next.includes(x.dir))
      .flatMap((x) =>
        x.manifest.commands.map((c) => ({
          id: `${x.dir}:${c.id}`,
          title: c.title,
          action: x.manifest.script ? "sandbox" : c.action,
          text: c.text,
          dir: x.manifest.script ? x.dir : undefined,
        }))
      );
    window.dispatchEvent(new CustomEvent("fn-plugin-commands", { detail: cmds }));
  };

  // 执行沙箱命令：来自命令面板的 fn-plugin-sandbox-run 事件
  useEffect(() => {
    const handler = async (e: Event) => {
      const detail = (e as CustomEvent).detail as { dir: string; commandId: string };
      const sb = getSandbox(detail?.dir);
      if (!sb) {
        window.dispatchEvent(new CustomEvent("fn-toast", { detail: "沙箱未加载（请先启用插件）" }));
        return;
      }
      try {
        const result = await sb.runCommand(detail.commandId);
        if (result !== undefined && result !== null) {
          window.dispatchEvent(new CustomEvent("fn-toast", { detail: String(result) }));
        }
      } catch (err) {
        window.dispatchEvent(new CustomEvent("fn-toast", { detail: String(err) }));
      }
    };
    window.addEventListener("fn-plugin-sandbox-run", handler);
    return () => window.removeEventListener("fn-plugin-sandbox-run", handler);
  }, []);

  const kindLabel = (k: string) =>
    k === "theme" ? "主题" : k === "both" ? "主题 + 命令" : "命令";

  const enabledThemes = useMemo(
    () => (plugins ?? []).filter((p) => enabled.includes(p.dir) && p.manifest.theme_css),
    [plugins, enabled]
  );

  const modal = (
    <div className="modal plugin-modal">
        <div className="modal-header">
          <span className="modal-title">
            <Puzzle size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
            插件管理
          </span>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          {plugins === null && <div className="template-loading">加载插件…</div>}
          {plugins !== null && plugins.length === 0 && (
            <div className="template-hint">
              暂无插件 —— 在库的 <code>plugins/</code> 文件夹中创建插件（含 manifest.json），
              支持主题插件（themeCss）与命令插件（commands）。
            </div>
          )}
          {plugins?.map((p) => {
            const on = enabled.includes(p.dir);
            const m = p.manifest;
            return (
              <div key={p.dir} className={`plugin-item ${on ? "enabled" : ""}`}>
                <div className="plugin-info">
                  <div className="plugin-name">
                    {m.name}
                    <span className="plugin-kind">
                      {m.kind === "theme" ? <Palette size={11} /> : <Command size={11} />}
                      {kindLabel(m.kind)}
                    </span>
                    <span className="plugin-version">v{m.version}</span>
                  </div>
                  <div className="plugin-desc">{m.description}</div>
                  <div className="plugin-author">
                    {m.author ? `作者：${m.author}` : "本地插件"}
                    {m.commands.length > 0 && ` · ${m.commands.length} 个命令`}
                    {m.script && (
                      <span className="plugin-sandbox">
                        <Shield size={11} /> 沙箱脚本
                      </span>
                    )}
                  </div>
                </div>
                <button
                  className={`plugin-toggle ${on ? "on" : ""}`}
                  onClick={() => toggle(p.dir, p)}
                  title={on ? "禁用" : "启用"}
                >
                  {applying === p.dir ? (
                    <span className="spin">…</span>
                  ) : on ? (
                    <PowerOff size={14} />
                  ) : (
                    <Power size={14} />
                  )}
                </button>
              </div>
            );
          })}
          {enabledThemes.length > 0 && (
            <div className="template-hint">
              已启用主题：{enabledThemes.map((t) => t.manifest.name).join("、")}
            </div>
          )}
        </div>
    </div>
  );
  return embedded ? modal : (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {modal}
    </div>
  );
}
