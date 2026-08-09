import { useEffect, useRef, useState } from "react";
import { ChevronUp, ChevronDown, Filter, X, Plus } from "lucide-react";
import { DatabaseData, Field, Row, FilterSpec, cellText, cellTextFor, CalcCtx, isReadOnlyField, newRowWithTime, uid } from "./types";

/** 单元格编辑器：按字段类型渲染 */
function CellEditor({
  field,
  value,
  onCommit,
  autoFocus,
}: {
  field: Field;
  value: unknown;
  onCommit: (v: unknown) => void;
  autoFocus?: boolean;
}) {
  const [draft, setDraft] = useState<string>(cellText(value));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) setTimeout(() => inputRef.current?.focus(), 10);
  }, [autoFocus]);

  const commit = () => {
    switch (field.type) {
      case "number": {
        const n = parseFloat(draft);
        onCommit(Number.isNaN(n) ? "" : n);
        break;
      }
      case "checkbox":
        break; // 由专用控件处理
      case "multi_select": {
        const arr = draft
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        onCommit(arr);
        break;
      }
      default:
        onCommit(draft);
    }
  };

  if (field.type === "checkbox") {
    return (
      <input
        type="checkbox"
        checked={Boolean(value)}
        onChange={(e) => onCommit(e.target.checked)}
      />
    );
  }

  if (field.type === "person") {
    return (
      <input
        ref={inputRef}
        className="cell-input"
        placeholder="多人用逗号分隔"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => onCommit(draft.split(/[,，]/).map((s) => s.trim()).filter(Boolean))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            onCommit(draft.split(/[,，]/).map((s) => s.trim()).filter(Boolean));
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
    );
  }

  if (field.type === "file") {
    return (
      <div className="cell-file">
        <span className="cell-file-name">{cellText(value) || "选择文件…"}</span>
        <button
          className="db-btn"
          title="选择本地文件导入"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={async () => {
            const { open } = await import("@tauri-apps/plugin-dialog");
            const { api } = await import("../../api");
            const s = await open({ multiple: false });
            if (typeof s === "string") {
              const r = await api.fileImport(s, "file").catch(() => null);
              if (r) onCommit(r.path);
            }
          }}
        >
          📎
        </button>
      </div>
    );
  }

  if (field.type === "select") {
    return (
      <select
        ref={inputRef as any}
        className="cell-select"
        value={cellText(value)}
        onChange={(e) => {
          onCommit(e.target.value);
        }}
        onBlur={commit}
      >
        <option value="">—</option>
        {(field.options ?? []).map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }

  if (field.type === "date") {
    return (
      <input
        ref={inputRef}
        type="date"
        value={cellText(value)}
        onChange={(e) => onCommit(e.target.value)}
        onBlur={commit}
      />
    );
  }

  return (
    <input
      ref={inputRef}
      className="cell-input"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commit();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** 单行筛选控件 */
function FilterRow({
  data,
  filter,
  index,
  onChange,
  onRemove,
}: {
  data: DatabaseData;
  filter: FilterSpec;
  index: number;
  onChange: (f: FilterSpec) => void;
  onRemove: () => void;
}) {
  const field = data.fields.find((f) => f.id === filter.fieldId);
  const options = field?.type === "select" ? field.options ?? [] : [];
  return (
    <div className="filter-row">
      <select
        value={filter.fieldId}
        onChange={(e) => onChange({ ...filter, fieldId: e.target.value, value: "" })}
      >
        {data.fields.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      <select
        value={filter.op}
        onChange={(e) => onChange({ ...filter, op: e.target.value as FilterSpec["op"] })}
      >
        <option value="contains">包含</option>
        <option value="equals">等于</option>
        <option value="not_equals">不等于</option>
        <option value="empty">为空</option>
        <option value="not_empty">不为空</option>
      </select>
      {filter.op !== "empty" && filter.op !== "not_empty" && (
        <>
          {options.length > 0 ? (
            <select
              value={String(filter.value ?? "")}
              onChange={(e) => onChange({ ...filter, value: e.target.value })}
            >
              <option value="">—</option>
              {options.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={String(filter.value ?? "")}
              onChange={(e) => onChange({ ...filter, value: e.target.value })}
              placeholder="筛选值"
            />
          )}
        </>
      )}
      <button className="icon-btn" onClick={onRemove} title="移除筛选">
        <X size={13} />
      </button>
      <span className="filter-index">#{index + 1}</span>
    </div>
  );
}

export default function TableView({
  data,
  visibleRows,
  onChange,
  ctx,
}: {
  data: DatabaseData;
  visibleRows: Row[];
  onChange: (d: DatabaseData) => void;
  ctx: CalcCtx;
}) {
  const [filterOpen, setFilterOpen] = useState(false);
  const [editingCell, setEditingCell] = useState<{ rowId: string; fieldId: string } | null>(null);
  const [groupBy, setGroupBy] = useState<string | null>(null);

  const updateRow = (rowId: string, fieldId: string, value: unknown) => {
    const now = new Date().toISOString().slice(0, 19).replace("T", " ");
    onChange({
      ...data,
      rows: data.rows.map((r) =>
        r.id === rowId
          ? { ...r, values: { ...r.values, [fieldId]: value, _updated: now } }
          : r
      ),
    });
  };

  const addRow = () => {
    const row = newRowWithTime(uid("r"));
    onChange({ ...data, rows: [...data.rows, row] });
  };

  const removeRow = (rowId: string) => {
    onChange({ ...data, rows: data.rows.filter((r) => r.id !== rowId) });
  };

  const toggleSort = (fieldId: string) => {
    const cur = data.sort;
    if (cur?.fieldId === fieldId) {
      onChange({ ...data, sort: cur.desc ? undefined : { fieldId, desc: true } });
    } else {
      onChange({ ...data, sort: { fieldId, desc: false } });
    }
  };

  const addFilter = () => {
    const first = data.fields[0];
    if (!first) return;
    onChange({
      ...data,
      filters: [...data.filters, { fieldId: first.id, op: "contains", value: "" }],
    });
    setFilterOpen(true);
  };

  return (
    <div className="db-table">
      <div className="db-toolbar-row">
        <button className="db-btn" onClick={addFilter}>
          <Filter size={13} /> 筛选
          {data.filters.length > 0 && <span className="db-badge">{data.filters.length}</span>}
        </button>
        <select
          className="db-group-select"
          value={groupBy ?? ""}
          onChange={(e) => setGroupBy(e.target.value || null)}
          title="按字段分组"
        >
          <option value="">不分组</option>
          {data.fields.map((f) => (
            <option key={f.id} value={f.id}>
              按「{f.name}」分组
            </option>
          ))}
        </select>
        {data.sort && (
          <span className="db-sort-indicator">
            {data.fields.find((f) => f.id === data.sort?.fieldId)?.name ?? "字段"}
            {data.sort.desc ? " ↓" : " ↑"}
          </span>
        )}
      </div>
      {filterOpen && (
        <div className="filter-panel">
          <div className="filter-panel-title">筛选条件</div>
          {data.filters.length === 0 && <div className="filter-empty">暂无筛选，点击下方添加</div>}
          {data.filters.map((f, i) => (
            <FilterRow
              key={i}
              data={data}
              filter={f}
              index={i}
              onChange={(nf) =>
                onChange({
                  ...data,
                  filters: data.filters.map((x, xi) => (xi === i ? nf : x)),
                })
              }
              onRemove={() =>
                onChange({ ...data, filters: data.filters.filter((_, xi) => xi !== i) })
              }
            />
          ))}
          <button
            className="db-btn"
            onClick={() => {
              const first = data.fields[0];
              if (first)
                onChange({
                  ...data,
                  filters: [...data.filters, { fieldId: first.id, op: "contains", value: "" }],
                });
            }}
          >
            <Plus size={13} /> 添加条件
          </button>
        </div>
      )}
      {/* 表格渲染（支持分组） */}
      {(() => {
        const renderTable = (rows: Row[]) => (
          <table className="db-table-el">
            <thead>
              <tr>
                <th className="db-rownum">#</th>
                {data.fields.map((f) => (
                  <th key={f.id} className="db-th" onClick={() => toggleSort(f.id)}>
                    <span className="db-th-label">{f.name}</span>
                    {data.sort?.fieldId === f.id &&
                      (data.sort.desc ? <ChevronDown size={12} /> : <ChevronUp size={12} />)}
                    <span className="db-th-type">{f.type}</span>
                  </th>
                ))}
                <th className="db-th-actions">
                  <button
                    className="db-btn"
                    onClick={() => {
                      onChange({
                        ...data,
                        fields: [
                          ...data.fields,
                          { id: uid(), name: `字段${data.fields.length + 1}`, type: "text" },
                        ],
                      });
                    }}
                    title="添加字段"
                  >
                    <Plus size={13} />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.id}>
                  <td className="db-rownum">{i + 1}</td>
                  {data.fields.map((f) => {
                    const readOnly = isReadOnlyField(f.type);
                    return (
                      <td
                        key={f.id}
                        className={`db-td ${readOnly ? "readonly" : ""}`}
                        onClick={() => {
                          if (!readOnly) setEditingCell({ rowId: row.id, fieldId: f.id });
                        }}
                      >
                        {!readOnly && editingCell?.rowId === row.id && editingCell.fieldId === f.id ? (
                          <CellEditor
                            field={f}
                            value={row.values[f.id]}
                            autoFocus
                            onCommit={(v) => {
                              updateRow(row.id, f.id, v);
                              setEditingCell(null);
                            }}
                          />
                        ) : (
                          <span className="db-cell-text">
                            {cellTextFor(row, f, data.fields, ctx) || "\u00A0"}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td className="db-td-actions">
                    <button className="icon-btn" onClick={() => removeRow(row.id)} title="删除行">
                      <X size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        );

        // 分组逻辑：按 groupBy 字段值分组，select 字段按选项顺序
        const grouped = (() => {
          if (!groupBy) return null;
          const map = new Map<string, Row[]>();
          visibleRows.forEach((r) => {
            const v = cellText(r.values[groupBy]) || "未分组";
            map.set(v, [...(map.get(v) ?? []), r]);
          });
          const field = data.fields.find((f) => f.id === groupBy);
          const order = field?.type === "select" ? field.options ?? [] : [];
          const rank = (k: string) =>
            k === "未分组" ? 999 : order.indexOf(k) >= 0 ? order.indexOf(k) : 500;
          return [...map.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
        })();

        return (
          <div className="db-table-scroll">
            {grouped ? (
              grouped.map(([group, rows]) => (
                <div key={group} className="db-group">
                  <div className="db-group-header">
                    <span className="db-group-name">{group}</span>
                    <span className="db-group-count">{rows.length}</span>
                  </div>
                  {renderTable(rows)}
                </div>
              ))
            ) : (
              renderTable(visibleRows)
            )}
            {visibleRows.length === 0 && <div className="db-empty">暂无数据</div>}
          </div>
        );
      })()}
      <div className="db-footer">
        <button className="db-btn" onClick={addRow}>
          <Plus size={13} /> 添加行
        </button>
        <span className="db-count">{visibleRows.length} 行</span>
      </div>
    </div>
  );
}
