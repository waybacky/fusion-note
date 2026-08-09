import { DatabaseData, Row, cellTextFor, CalcCtx } from "./types";

/** 画廊视图：卡片网格 */
export default function GalleryView({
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

  return (
    <div className="db-gallery">
      {visibleRows.length === 0 && <div className="db-empty">暂无数据</div>}
      {visibleRows.map((row) => (
        <div key={row.id} className="gallery-card" onClick={() => onOpenRow?.(row)}>
          <div className="gallery-card-title">
            {cellTextFor(row, titleField!, data.fields, ctx) || "（无标题）"}
          </div>
          {data.fields
            .filter((f) => f.id !== titleField?.id)
            .slice(0, 4)
            .map((f) => {
              const v = cellTextFor(row, f, data.fields, ctx);
              if (!v) return null;
              return (
                <div key={f.id} className="gallery-card-field">
                  <span className="gallery-field-name">{f.name}</span>
                  <span className="gallery-field-value">{v}</span>
                </div>
              );
            })}
        </div>
      ))}
    </div>
  );
}
