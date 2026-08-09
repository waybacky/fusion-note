import { useEffect, useState } from "react";
import { X } from "lucide-react";
import "./NoteProperties.css";

export default function NoteProperties({ frontmatter, onSave, onClose }: {
  frontmatter: string;
  onSave: (value: string) => Promise<void>;
  onClose: () => void;
}) {
  const [source, setSource] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setSource(frontmatter.replace(/^---\r?\n?/, "").replace(/\r?\n---\s*$/, ""));
  }, [frontmatter]);

  const save = async () => {
    if (/^---\s*$/m.test(source)) { setError("属性内容不能包含单独一行的 ---"); return; }
    setBusy(true); setError("");
    try { await onSave(`---\n${source.trimEnd()}\n---`); onClose(); }
    catch (err) { setError(String(err)); }
    finally { setBusy(false); }
  };

  return <div className="modal-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="modal note-properties-modal" role="dialog" aria-label="笔记属性">
      <div className="modal-header"><span className="modal-title">笔记属性</span>
        <button className="icon-btn" aria-label="关闭" onClick={onClose}><X size={15} /></button></div>
      <div className="modal-body">
        <p>编辑 Markdown 文件顶部的 YAML 属性。可使用 tags、aliases、status、date 等字段；已有字段会原样保留。</p>
        <textarea className="modal-input" aria-label="YAML 属性内容" rows={12} value={source} onChange={event => setSource(event.target.value)}
          spellCheck={false} placeholder={'tags: [项目, 待办]\naliases: [别名]\nstatus: 进行中'} />
        {error && <p role="alert">{error}</p>}
        <div className="modal-actions"><button className="btn-primary" disabled={busy} onClick={() => void save()}>{busy ? "保存中…" : "保存属性"}</button></div>
      </div>
    </div>
  </div>;
}
