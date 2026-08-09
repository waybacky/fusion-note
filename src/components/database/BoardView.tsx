import { Plus } from "lucide-react";
import { DatabaseData, Row, cellText, cellTextFor, CalcCtx, newRowWithTime, uid } from "./types";

/** 看板视图：按单选字段分组，卡片可拖到其他组 */
export default function BoardView({
  data,
  visibleRows,
  onChange,
  onOpenRow,
  ctx,
}: {
  data: DatabaseData;
  visibleRows: Row[];
  onChange: (d: DatabaseData) => void;
  onOpenRow?: (row: Row) => void;
  ctx: CalcCtx;
}) {
  const groupFieldId = data.boardFieldId ?? data.fields.find((f) => f.type === "select")?.id;
  const groupField = data.fields.find((f) => f.id === groupFieldId);
  const options = groupField?.options ?? [];
  const unknown = visibleRows.map(row => cellText(row.values[groupFieldId ?? ""]))
    .filter(value => value && !options.includes(value));
  const groups = [...new Set([...options, ...unknown]), ""]; // Preserve old values after option renames.

  const moveTo = (rowId: string, value: string) => {
    if (!groupField) return;
    onChange({
      ...data,
      rows: data.rows.map((r) =>
        r.id === rowId ? { ...r, values: { ...r.values, [groupField.id]: value } } : r
      ),
    });
  };

  const addRow = (value: string) => {
    if (!groupField) return;
    const row = newRowWithTime(uid("r"));
    onChange({
      ...data,
      rows: [
        ...data.rows,
        { ...row, values: { ...row.values, [groupField.id]: value } },
      ],
    });
  };

  const titleField = data.fields.find((f) => f.id === "title") ?? data.fields[0];

  return (
    <div className="db-board">
      {groups.map((g) => {
        const rows = visibleRows.filter((r) => cellText(r.values[groupFieldId ?? ""]) === g);
        const label = g === "" ? "未分组" : g;
        return (
          <div key={g || "__empty"} className="board-column" data-empty={g === ""}
            onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); moveTo(e.dataTransfer.getData("text/plain"), g); }}>
            <div className="board-column-header">
              <span className={`board-dot ${g === "" ? "empty" : ""}`} />
              <span className="board-column-title">{label}</span>
              <span className="board-column-count">{rows.length}</span>
            </div>
            <div className="board-column-body">
              {rows.map((row) => (
                <div
                  key={row.id}
                  className="board-card"
                  draggable
                  onClick={() => onOpenRow?.(row)}
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", row.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData("text/plain");
                    moveTo(id, g);
                  }}
                >
                  {titleField && (
                    <div className="board-card-title">{cellTextFor(row, titleField, data.fields, ctx) || "（无标题）"}</div>
                  )}
                  {data.fields
                    .filter((f) => f.id !== groupFieldId && f.id !== titleField?.id)
                    .slice(0, 3)
                    .map((f) => {
                      const v = cellTextFor(row, f, data.fields, ctx);
                      if (!v) return null;
                      return (
                        <div key={f.id} className="board-card-field">
                          <span className="board-card-field-name">{f.name}：</span>
                          {v}
                        </div>
                      );
                    })}
                </div>
              ))}
              <button className="board-add" onClick={() => addRow(g)}>
                <Plus size={12} /> 添加
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
