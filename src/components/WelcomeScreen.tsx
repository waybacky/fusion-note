import { useState } from "react";
import { FolderPlus, FolderOpen, Loader2, FileText, Share2, Database } from "lucide-react";
import { useVaultStore } from "../store/vault";

export default function WelcomeScreen() {
  const vault = useVaultStore();
  const [busy, setBusy] = useState<string | null>(null);

  const pickFolder = async (mode: "create" | "open") => {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected !== "string") return;
      setBusy(mode);
      if (mode === "create") {
        await vault.createVault(selected);
      } else {
        await vault.openVault(selected);
      }
      setBusy(null);
    } catch (e) {
      console.error(e);
      setBusy(null);
    }
  };

  return (
    <div className="welcome">
      <div className="welcome-card">
        <img className="welcome-logo" src={`${import.meta.env.BASE_URL}fusion-note-logo.png`} width={68} height={68} alt="" />
        <h1>Fusion Note</h1>
        <p className="welcome-sub">轻盈、专注的本地知识库</p>
        <div className="welcome-features">
          <div className="welcome-feature">
            <FileText size={16} />
            本地 Markdown
          </div>
          <div className="welcome-feature">
            <Share2 size={16} />
            双链与图谱
          </div>
          <div className="welcome-feature">
            <Database size={16} />
            数据库视图
          </div>
        </div>
        <div className="welcome-actions">
          <button
            className="btn-primary"
            disabled={!!busy}
            onClick={() => pickFolder("create")}
          >
            {busy === "create" ? <Loader2 size={15} className="spin" /> : <FolderPlus size={15} />}
            创建新库
          </button>
          <button className="btn-secondary" disabled={!!busy} onClick={() => pickFolder("open")}>
            {busy === "open" ? <Loader2 size={15} className="spin" /> : <FolderOpen size={15} />}
            打开已有库
          </button>
        </div>
        <p className="welcome-hint">所有数据以 Markdown 文件保存在本地，数据完全由你掌控</p>
      </div>
    </div>
  );
}
