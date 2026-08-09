import { X, FileText, Database, LayoutGrid } from "lucide-react";

export interface TabState {
  id: string;
  path: string;
  title: string;
}

interface Props {
  tabs: TabState[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
}

function iconFor(path: string) {
  if (path.endsWith(".json") && path.startsWith("databases/")) return <Database size={13} />;
  if (path.endsWith(".canvas.json")) return <LayoutGrid size={13} />;
  return <FileText size={13} />;
}

export default function TabBar({ tabs, activeId, onActivate, onClose }: Props) {
  if (tabs.length === 0) return null;
  return (
    <div className="tabbar">
      {tabs.map((t) => (
        <div
          key={t.id}
          className={`tab-item ${t.id === activeId ? "active" : ""}`}
          onClick={() => onActivate(t.id)}
          title={t.path}
        >
          {iconFor(t.path)}
          <span className="tab-title">{t.title}</span>
          <button
            className="tab-close"
            title="关闭"
            onClick={(e) => {
              e.stopPropagation();
              onClose(t.id);
            }}
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
