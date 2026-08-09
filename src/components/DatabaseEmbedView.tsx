import React, { useEffect, useState } from "react";
import { NodeViewWrapper } from "@tiptap/react";
import { DatabaseData, cellText } from "./database/types";
import { loadDatabase } from "../utils/database";
import { Database, ExternalLink, Loader2 } from "lucide-react";

interface Props {
  node: any;
  selected: boolean;
}

/** 嵌入式数据库视图：读取 JSON 并渲染迷你表格 */
const DatabaseEmbedView: React.FC<Props> = ({ node, selected }) => {
  const path = node.attrs.path as string;
  const [data, setData] = useState<DatabaseData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadDatabase(path)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  const openDatabase = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent("fn-open-path", { detail: path }));
  };

  const titleField = data?.fields.find((f) => f.id === "title") ?? data?.fields[0];
  void titleField;

  return (
    <NodeViewWrapper as="div" className={`db-embed ${selected ? "selected" : ""}`} data-drag-handle={false}>
      {error && (
        <div className="db-embed-error">
          <Database size={14} /> 数据库加载失败：{error}
        </div>
      )}
      {!data && !error && (
        <div className="db-embed-loading">
          <Loader2 size={14} className="spin" /> 加载数据库…
        </div>
      )}
      {data && (
        <div className="db-embed-body">
          <div className="db-embed-header">
            <Database size={14} />
            <span className="db-embed-name">{data.name}</span>
            <span className="db-embed-count">{data.rows.length} 条</span>
            <button className="db-embed-open" onClick={openDatabase} title="打开数据库">
              <ExternalLink size={13} /> 打开
            </button>
          </div>
          <table className="db-embed-table">
            <thead>
              <tr>
                {data.fields.slice(0, 4).map((f) => (
                  <th key={f.id}>{f.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.slice(0, 5).map((r) => (
                <tr key={r.id}>
                  {data.fields.slice(0, 4).map((f) => (
                    <td key={f.id}>{cellText(r.values[f.id]) || "\u00A0"}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {data.rows.length > 5 && (
            <div className="db-embed-more">…还有 {data.rows.length - 5} 条</div>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
};

export default DatabaseEmbedView;
