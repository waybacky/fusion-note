import { useEffect, useState } from "react";
import { api, VersionInfo } from "../api";
import { flushEditors } from "../utils/writeQueue";
import { confirmDialog } from "../utils/confirm";
import "./VersionHistory.css";

export default function VersionHistory({ path, reloadKey }: { path: string | null; reloadKey: number }) {
  const [versions, setVersions] = useState<VersionInfo[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setVersions([]); setSelected(null); setPreview(""); setError("");
    if (path) api.historyList(path).then(items => {
      if (!cancelled) setVersions(items);
    }).catch(err => { if (!cancelled) setError(String(err)); });
    return () => { cancelled = true; };
  }, [path, reloadKey, refresh]);

  useEffect(() => {
    let cancelled = false;
    setPreview("");
    if (path && selected) api.historyRead(path, selected).then(content => {
      if (!cancelled) setPreview(content);
    }).catch(err => { if (!cancelled) setError(String(err)); });
    return () => { cancelled = true; };
  }, [path, selected]);

  const restore = async () => {
    if (!path || !selected || busy) return;
    if (!await confirmDialog("恢复此版本？当前内容会先保留到版本历史，可再次恢复。")) return;
    setBusy(true); setError("");
    try {
      await flushEditors();
      await api.historyRestore(path, selected);
      window.dispatchEvent(new CustomEvent("fn-reload-note", { detail: path }));
      window.dispatchEvent(new CustomEvent("fn-toast", { detail: "已恢复历史版本，恢复前内容已保留" }));
      setRefresh(n => n + 1);
    } catch (err) { setError(String(err)); }
    finally { setBusy(false); }
  };

  return <div className="version-history">
    <p>每次保存保留上一版本，最多 30 份。</p>
    <button disabled={!path || busy} onClick={() => setRefresh(n => n + 1)}>刷新历史</button>
    {error && <p role="alert">{error}</p>}
    {!path && <p>打开一篇笔记查看版本历史。</p>}
    {path && versions.length === 0 && <p>暂无历史版本，修改并保存后会自动记录。</p>}
    <div className="version-list">{versions.map(version => <button key={version.timestamp}
      className={selected === version.timestamp ? "selected" : ""}
      onClick={() => setSelected(version.timestamp)}>{version.time_label}</button>)}</div>
    {selected && <><pre className="version-preview">{preview}</pre>
      <button className="btn-primary" disabled={busy} onClick={() => void restore()}>{busy ? "恢复中…" : "恢复此版本"}</button></>}
  </div>;
}
