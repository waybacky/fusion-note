import { DatabaseData, Row, cellTextFor, CalcCtx } from "./types";

/** 列表视图：紧凑行列表 */
export default function ListView({
  data,
  visibleRows,
  onOpenRow,
  ctx,
}: {
  data: DatabaseData;
  visibleRows: Row[];
  onOpenRow?: (row: Row) => void;
  ctx: CalcCtx;
}) {
  const titleField = data.fields.find((f) => f.id === "title") ?? data.fields[0];
  const extraFields = data.fields.filter((f) => f.id !== titleField?.id).slice(0, 3);

  return (
    <div className="db-list">
      {visibleRows.length === 0 && <div className="db-empty">暂无数据</div>}
      {visibleRows.map((row) => (
        <div key={row.id} className="list-row" onClick={() => onOpenRow?.(row)}>
          <span className="list-row-title">
            {cellTextFor(row, titleField!, data.fields, ctx) || "（无标题）"}
          </span>
          {extraFields.map((f) => {
            const v = cellTextFor(row, f, data.fields, ctx);
            if (!v) return null;
            return (
              <span key={f.id} className="list-row-extra">
                {v}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}
