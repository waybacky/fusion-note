import { X, Keyboard } from "lucide-react";

interface Props {
  onClose: () => void;
  /** 内嵌模式：不带遮罩，用于设置面板内页面切换 */
  embedded?: boolean;
}

const SHORTCUTS: [string, string][] = [
  ["Ctrl+Shift+P", "命令面板"],
  ["Ctrl+P", "聚焦搜索"],
  ["Ctrl+Shift+F", "专注模式"],
  ["Ctrl+B / Ctrl+I", "加粗 / 斜体"],
  ["Ctrl+Shift+1~6", "标题 1-6"],
  ["Ctrl+Z / Ctrl+Shift+Z", "撤销 / 重做（编辑器与画布）"],
  ["Ctrl+Y", "重做（画布）"],
  ["Ctrl+D", "复制当前块（编辑器）"],
  ["Ctrl+C / Ctrl+V / Ctrl+X", "复制 / 粘贴 / 剪切（画布）"],
  ["Delete", "删除选中（画布）"],
  ["/", "斜杠命令（编辑器）"],
  ["[[", "双向链接补全（编辑器）"],
  ["Esc", "关闭弹窗 / 取消选择"],
  ["Space 或中键", "画布平移"],
  ["滚轮", "画布缩放 / 图谱缩放"],
];

export default function ShortcutsModal({ onClose, embedded }: Props) {
  const modal = (
    <div className="modal shortcuts-modal">
        <div className="modal-header">
          <span className="modal-title">
            <Keyboard size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
            快捷键参考
          </span>
          <button className="icon-btn" onClick={onClose}><X size={15} /></button>
        </div>
        <div className="modal-body">
          <table className="shortcuts-table">
            <tbody>
              {SHORTCUTS.map(([key, desc]) => (
                <tr key={key}>
                  <td><kbd>{key}</kbd></td>
                  <td>{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
    </div>
  );
  return embedded ? modal : (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {modal}
    </div>
  );
}
