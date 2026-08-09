import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DatabaseData, Row, cellText, cellTextFor } from "./types";

/** 日历视图：按日期字段在月历上展示 */
export default function CalendarView({
  data,
  visibleRows,
  onOpenRow,
}: {
  data: DatabaseData;
  visibleRows: Row[];
  onOpenRow?: (row: Row) => void;
}) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());

  const fieldId = data.calendarFieldId ?? data.fields.find((f) => f.type === "date")?.id;
  const titleField = data.fields.find((f) => f.id === "title") ?? data.fields[0];

  const cells = useMemo(() => {
    const first = new Date(year, month, 1);
    const startDay = (first.getDay() + 6) % 7; // 周一开始
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const out: (Date | null)[] = [];
    for (let i = 0; i < startDay; i++) out.push(null);
    for (let d = 1; d <= daysInMonth; d++) out.push(new Date(year, month, d));
    while (out.length % 7 !== 0) out.push(null);
    return out;
  }, [year, month]);

  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const rowsByDate = useMemo(() => {
    const map = new Map<string, Row[]>();
    if (!fieldId) return map;
    visibleRows.forEach((r) => {
      const v = cellText(r.values[fieldId]);
      if (!v) return;
      const d = v.slice(0, 10);
      map.set(d, [...(map.get(d) ?? []), r]);
    });
    return map;
  }, [visibleRows, fieldId]);

  const today = fmt(new Date());

  return (
    <div className="db-calendar">
      <div className="calendar-nav">
        <button className="db-btn" onClick={() => setMonth((m) => (m === 0 ? (setYear((y) => y - 1), 11) : m - 1))}>
          <ChevronLeft size={14} />
        </button>
        <span className="calendar-title">
          {year} 年 {month + 1} 月
        </span>
        <button className="db-btn" onClick={() => setMonth((m) => (m === 11 ? (setYear((y) => y + 1), 0) : m + 1))}>
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="calendar-grid calendar-header">
        {["一", "二", "三", "四", "五", "六", "日"].map((d) => (
          <div key={d} className="calendar-day-name">{d}</div>
        ))}
      </div>
      <div className="calendar-grid">
        {cells.map((d, i) => {
          if (!d) return <div key={i} className="calendar-cell empty" />;
          const key = fmt(d);
          const dayRows = rowsByDate.get(key) ?? [];
          return (
            <div
              key={i}
              className={`calendar-cell ${key === today ? "today" : ""}`}
            >
              <div className="calendar-day">{d.getDate()}</div>
              <div className="calendar-events">
                {dayRows.slice(0, 3).map((r) => (
                  <div
                    key={r.id}
                    className="calendar-event"
                    title={cellTextFor(r, titleField!, data.fields, { allDatabases: [] })}
                    onClick={() => onOpenRow?.(r)}
                  >
                    {cellTextFor(r, titleField!, data.fields, { allDatabases: [] }) || "（无标题）"}
                  </div>
                ))}
                {dayRows.length > 3 && (
                  <div className="calendar-more">+{dayRows.length - 3} 更多</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
