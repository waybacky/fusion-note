import { useEffect, useRef, useState } from "react";
import { FilePlus2, CalendarDays, X, Loader2 } from "lucide-react";
import { api } from "../api";
import { renderTemplate, dailyNoteTemplate, todayTitle, readClipboardText } from "../utils/template";
import { useVaultStore } from "../store/vault";

interface Props {
  onClose: () => void;
}

/**
 * 模板选择弹窗：空白笔记 / 每日笔记 / 自定义模板
 */
export default function TemplatePicker({ onClose }: Props) {
  const vault = useVaultStore();
  const [templates, setTemplates] = useState<string[] | null>(null);
  const [title, setTitle] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.templatesList().then(setTemplates).catch(() => setTemplates([]));
    inputRef.current?.focus();
  }, []);

  const createFrom = async (tplName: string | null) => {
    const t = title.trim() || (tplName === "daily" ? todayTitle() : "未命名");
    const clipboardText = await readClipboardText();
    try {
      let rel: string;
      if (tplName === "daily") {
        // 每日笔记：今日标题，用每日模板
        const custom = await api.templateRead("每日笔记").catch(() => null);
        const tpl = custom ?? dailyNoteTemplate();
        const content = renderTemplate(tpl, { title: t }, clipboardText);
        rel = await api.noteCreate(t, undefined);
        await api.fileSave(rel, content);
      } else if (tplName) {
        const tpl = await api.templateRead(tplName);
        const content = renderTemplate(tpl, { title: t }, clipboardText);
        rel = await api.noteCreate(t, undefined);
        await api.fileSave(rel, content);
      } else {
        rel = await api.noteCreate(t, undefined);
      }
      await vault.refreshTree();
      await vault.refreshPages();
      onClose();
      window.dispatchEvent(new CustomEvent("fn-open-note-path", { detail: rel }));
    } catch (e) {
      console.error(e);
      window.alert(`创建失败：${e}`);
    }
  };

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <span className="modal-title">新建笔记</span>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          <input
            ref={inputRef}
            className="modal-input"
            placeholder="笔记标题…（留空用模板默认）"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && createFrom(null)}
          />
          <div className="template-list">
            <div className="template-item" onClick={() => createFrom(null)}>
              <FilePlus2 size={16} className="template-icon" />
              <div>
                <div className="template-name">空白笔记</div>
                <div className="template-desc">不套用任何模板</div>
              </div>
            </div>
            <div className="template-item" onClick={() => createFrom("daily")}>
              <CalendarDays size={16} className="template-icon" />
              <div>
                <div className="template-name">每日笔记（{todayTitle()}）</div>
                <div className="template-desc">一键创建今天的日记</div>
              </div>
            </div>
            {templates === null && (
              <div className="template-loading">
                <Loader2 size={14} className="spin" /> 加载模板…
              </div>
            )}
            {templates?.map((t) => (
              <div key={t} className="template-item" onClick={() => createFrom(t)}>
                <FilePlus2 size={16} className="template-icon" />
                <div>
                  <div className="template-name">{t}</div>
                  <div className="template-desc">使用模板「{t}」创建</div>
                </div>
              </div>
            ))}
            {templates && templates.length === 0 && (
              <div className="template-hint">无自定义模板 —— 可在库的 templates/ 文件夹添加 .md 模板</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
