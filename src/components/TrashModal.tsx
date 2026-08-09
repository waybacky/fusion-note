import { useEffect, useState } from "react";
import { X, Trash2, RotateCcw, Loader2 } from "lucide-react";
import { api, TrashItem } from "../api";
import { confirmDialog } from "../utils/confirm";
import { useVaultStore } from "../store/vault";

interface Props {
  onClose: () => void;
}

/** 回收站：查看已删除笔记、还原、永久删除、清空全部 */
export default function TrashModal({ onClose }: Props) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    try {
      setItems(await api.trashList());
    } catch (e) {
      setMsg(String(e));
      setItems([]);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const restore = async (id: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const path = await api.trashRestore(id);
      setMsg(`已还原：${path}`);
      await load();
      const vault = useVaultStore.getState();
      await vault.refreshTree();
      await vault.refreshPages().catch(() => {});
    } catch (e) {
      setMsg(String(e));
    }
    setBusy(false);
  };

  const remove = async (id: string) => {
    const ok = await confirmDialog("永久删除该笔记？此操作不可恢复。");
    if (!ok) return;
    setBusy(true);
    setMsg(null);
    try {
      await api.trashDelete(id);
      await load();
    } catch (e) {
      setMsg(String(e));
    }
    setBusy(false);
  };

  const clearAll = async () => {
    const ok = await confirmDialog("清空回收站？所有已删除笔记将永久删除，不可恢复。");
    if (!ok) return;
    setBusy(true);
    setMsg(null);
    try {
      const n = await api.trashClear();
      setMsg(`已清空回收站（${n} 个文件）`);
      await load();
    } catch (e) {
      setMsg(String(e));
    }
    setBusy(false);
  };

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal trash-modal">
        <div className="modal-header">
          <span className="modal-title">
            <Trash2 size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
            回收站
            {items && items.length > 0 && <span className="panel-count">{items.length}</span>}
          </span>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          {msg && <div className="sync-result ok">{msg}</div>}

          {items === null && <div className="template-loading">加载中…</div>}
          {items && items.length === 0 && <div className="panel-empty">回收站是空的</div>}

          {items && items.length > 0 && (
            <>
              <div className="trash-list">
                {items.map((t) => (
                  <div key={t.id} className="trash-row">
                    <div className="trash-info">
                      <div className="trash-name">{t.display_name}</div>
                      <div className="trash-meta">
                        {t.original_path} · {t.deleted_at}
                      </div>
                    </div>
                    <button
                      className="btn-secondary trash-btn"
                      disabled={busy}
                      onClick={() => restore(t.id)}
                      title="还原到原位置"
                    >
                      <RotateCcw size={12} /> 还原
                    </button>
                    <button
                      className="icon-btn"
                      disabled={busy}
                      onClick={() => remove(t.id)}
                      title="永久删除"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
              <div className="trash-actions">
                <button className="btn-secondary danger" disabled={busy} onClick={clearAll}>
                  {busy ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />}
                  清空回收站
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
