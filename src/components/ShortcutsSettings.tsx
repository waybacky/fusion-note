import { useState } from "react";
import { X, Keyboard, RotateCcw } from "lucide-react";
import { GLOBAL_COMMANDS, getShortcut, setShortcut, parseEventCombo } from "../utils/shortcuts";

interface Props {
  onClose: () => void;
  /** 内嵌模式：不带遮罩，用于设置面板内页面切换 */
  embedded?: boolean;
}

export default function ShortcutsSettings({ onClose, embedded }: Props) {
  const [recording, setRecording] = useState<string | null>(null);
  const [, force] = useState(0);

  const startRecord = (id: string) => {
    setRecording(id);
  };

  const onKeyDown = (e: React.KeyboardEvent, id: string) => {
    if (recording !== id) return;
    e.preventDefault();
    e.stopPropagation();
    // 单独按下修饰键（Ctrl/Shift/Alt 等）时忽略，等待主键，避免录成 "Ctrl+Control"
    if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
    const combo = parseEventCombo(e.nativeEvent);
    if (combo && combo !== "Escape") {
      setShortcut(id, combo);
    }
    setRecording(null);
    force((x) => x + 1);
  };

  const resetAll = () => {
    GLOBAL_COMMANDS.forEach((c) => setShortcut(c.id, ""));
    force((x) => x + 1);
  };

  const modal = (
    <div className="modal shortcuts-modal">
        <div className="modal-header">
          <span className="modal-title">
            <Keyboard size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
            快捷键自定义
          </span>
          <button className="icon-btn" onClick={onClose}><X size={15} /></button>
        </div>
        <div className="modal-body">
          <p className="sync-hint">
            点击某个命令行，然后按下新的组合键即可绑定。留空则使用默认值（未设置默认值的命令需手动绑定）。
            编辑器内部快捷键（加粗、斜体等）保持默认。
          </p>
          <table className="shortcuts-table">
            <tbody>
              {GLOBAL_COMMANDS.map((c) => {
                const current = getShortcut(c.id) || c.default;
                return (
                  <tr key={c.id}>
                    <td className="shortcut-cmd-title">{c.title}</td>
                    <td className="shortcut-record-cell">
                      <button
                        className={`shortcut-record ${recording === c.id ? "recording" : ""}`}
                        onClick={() => startRecord(c.id)}
                        onKeyDown={(e) => onKeyDown(e, c.id)}
                        tabIndex={0}
                        title="点击后按下组合键"
                      >
                        {recording === c.id ? "按下组合键…" : current || "未绑定"}
                      </button>
                      {current && (
                        <button
                          className="icon-btn"
                          title="重置为默认"
                          onClick={() => {
                            setShortcut(c.id, "");
                            force((x) => x + 1);
                          }}
                        >
                          <RotateCcw size={12} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="modal-actions">
            <button className="btn-secondary" onClick={resetAll}>
              <RotateCcw size={14} /> 全部重置
            </button>
          </div>
        </div>
    </div>
  );
  return embedded ? modal : (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {modal}
    </div>
  );
}
