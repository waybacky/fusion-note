import { useState, useEffect } from "react";
import {
  Table2, Columns3, CalendarDays, LayoutGrid, List, Settings2, X, Plus, FileText,
} from "lucide-react";
import {
  DatabaseData, Field, Row, ViewType, FIELD_TYPES, uid, cellText, CalcCtx,
  isReadOnlyField, cellTextFor, applyFilters, applySort, selectSavedView,
  syncActiveView, snapshotView, removeDatabaseField, FilterSpec,
} from "./types";
import { renderTemplate } from "../../utils/template";
import TableView from "./TableView";
import BoardView from "./BoardView";
import CalendarView from "./CalendarView";
import GalleryView from "./GalleryView";
import ListView from "./ListView";

const VIEWS: { value: ViewType; label: string; icon: React.ReactNode }[] = [
  { value: "table", label: "表格", icon: <Table2 size={14} /> },
  { value: "board", label: "看板", icon: <Columns3 size={14} /> },
  { value: "calendar", label: "日历", icon: <CalendarDays size={14} /> },
  { value: "gallery", label: "画廊", icon: <LayoutGrid size={14} /> },
  { value: "list", label: "列表", icon: <List size={14} /> },
];

/** 行详情编辑弹窗 */
function RowEditor({
  data,
  row,
  ctx,
  onSave,
  onClose,
}: {
  data: DatabaseData;
  row: Row;
  ctx: CalcCtx;
  onSave: (r: Row) => void;
  onClose: () => void;
}) {
  const [values, setValues] = useState<Record<string, unknown>>({ ...row.values });
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal db-row-modal">
        <div className="modal-header">
          <span className="modal-title">编辑条目</span>
          <button className="icon-btn" onClick={onClose}><X size={15} /></button>
        </div>
        <div className="modal-body">
          {data.fields.map((f) => {
            // 只读字段：公式/汇总/时间戳
            if (isReadOnlyField(f.type)) {
              return (
                <div key={f.id} className="row-editor-field">
                  <label className="row-editor-label">{f.name}（只读）</label>
                  <div className="row-editor-readonly">
                    {cellTextFor(row, f, data.fields, ctx) || "—"}
                  </div>
                </div>
              );
            }
            // 关联字段：目标库行多选
            if (f.type === "relation") {
              const targetDb = ctx.allDatabases.find((d) => d.name === (f.options?.[0] ?? ""));
              const titleField = targetDb?.fields.find((x) => x.id === "title") ?? targetDb?.fields[0];
              const selected = Array.isArray(values[f.id]) ? (values[f.id] as unknown[]) : [];
              const selectedIds = new Set((targetDb?.rows ?? []).filter(tr => selected.some(ref =>
                typeof ref === "object" && ref !== null && "rowId" in ref
                  ? ref.rowId === tr.id : ref === cellText(tr.values[titleField?.id ?? ""])
              )).map(tr => tr.id));
              const toggle = (id: string) => {
                const nextIds = new Set(selectedIds);
                if (nextIds.has(id)) nextIds.delete(id); else nextIds.add(id);
                const next = [...nextIds].map(rowId => ({ rowId }));
                setValues({ ...values, [f.id]: next });
              };
              return (
                <div key={f.id} className="row-editor-field">
                  <label className="row-editor-label">{f.name}（关联：{f.options?.[0] ?? "未设置"}）</label>
                  {!targetDb && <div className="row-editor-readonly">目标数据库不存在</div>}
                  <div className="relation-list">
                    {(targetDb?.rows ?? []).map((tr) => {
                      const label = cellText(tr.values[titleField?.id ?? ""]) || "（无标题）";
                      return (
                        <label key={tr.id} className="relation-item">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(tr.id)}
                            onChange={() => toggle(tr.id)}
                          />
                          {label}
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            }
            return (
              <div key={f.id} className="row-editor-field">
                <label className="row-editor-label">{f.name}</label>
                {f.type === "textarea" ? (
                  <textarea
                    className="modal-input"
                    value={cellText(values[f.id])}
                    onChange={(e) => setValues({ ...values, [f.id]: e.target.value })}
                    rows={3}
                  />
                ) : f.type === "select" ? (
                  <select
                    className="modal-input"
                    value={cellText(values[f.id])}
                    onChange={(e) => setValues({ ...values, [f.id]: e.target.value })}
                  >
                    <option value="">—</option>
                    {(f.options ?? []).map((o) => (
                      <option key={o} value={o}>{o}</option>
                    ))}
                  </select>
                ) : f.type === "multi_select" ? (
                  <input
                    className="modal-input"
                    placeholder="逗号分隔多个选项"
                    value={cellText(values[f.id])}
                    onChange={(e) =>
                      setValues({
                        ...values,
                        [f.id]: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                      })
                    }
                  />
                ) : f.type === "person" ? (
                  <input
                    className="modal-input"
                    placeholder="多人用逗号分隔"
                    value={cellText(values[f.id])}
                    onChange={(e) =>
                      setValues({
                        ...values,
                        [f.id]: e.target.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
                      })
                    }
                  />
                ) : f.type === "file" ? (
                  <div className="cell-file">
                    <span className="cell-file-name">{cellText(values[f.id]) || "未选择文件"}</span>
                    <button
                      className="db-btn"
                      onClick={async () => {
                        const { open } = await import("@tauri-apps/plugin-dialog");
                        const { api } = await import("../../api");
                        const s = await open({ multiple: false });
                        if (typeof s === "string") {
                          const r = await api.fileImport(s, "file").catch(() => null);
                          if (r) setValues({ ...values, [f.id]: r.path });
                        }
                      }}
                    >
                      📎 选择文件
                    </button>
                  </div>
                ) : f.type === "checkbox" ? (
                  <label className="row-editor-checkbox">
                    <input
                      type="checkbox"
                      checked={Boolean(values[f.id])}
                      onChange={(e) => setValues({ ...values, [f.id]: e.target.checked })}
                    />
                    {cellText(values[f.id]) === "true" ? "是" : "否"}
                  </label>
                ) : f.type === "date" ? (
                  <input
                    className="modal-input"
                    type="date"
                    value={cellText(values[f.id])}
                    onChange={(e) => setValues({ ...values, [f.id]: e.target.value })}
                  />
                ) : (
                  <input
                    className="modal-input"
                    value={cellText(values[f.id])}
                    onChange={(e) => setValues({ ...values, [f.id]: e.target.value })}
                  />
                )}
              </div>
            );
          })}
          <div className="modal-actions">
            <button
              className="btn-primary"
              onClick={() => {
                onSave({ ...row, values: { ...values, _updated: now } });
                onClose();
              }}
            >
              保存
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 字段管理弹窗 */
function FieldManager({
  data,
  ctx,
  onChange,
  onClose,
}: {
  data: DatabaseData;
  ctx: CalcCtx;
  onChange: (d: DatabaseData) => void;
  onClose: () => void;
}) {
  const updateField = (fieldId: string, patch: Partial<Field>) => {
    onChange({
      ...data,
      fields: data.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)),
    });
  };
  const removeField = (fieldId: string) => {
    onChange(removeDatabaseField(data, fieldId));
  };

  const relationFields = data.fields.filter((f) => f.type === "relation");
  const otherDbs = ctx.allDatabases.filter((d) => d.name !== data.name);

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal db-field-modal">
        <div className="modal-header">
          <span className="modal-title">字段管理</span>
          <button className="icon-btn" onClick={onClose}><X size={15} /></button>
        </div>
        <div className="modal-body">
          {data.fields.map((f) => {
            let extra: React.ReactNode = null;
            if (f.type === "formula") {
              extra = (
                <input
                  className="modal-input field-options-input"
                  placeholder='公式：{标题} + {数量}，支持 + - * / 与字符串拼接'
                  defaultValue={f.options?.[0] ?? ""}
                  onBlur={(e) => updateField(f.id, { options: [e.target.value] })}
                />
              );
            } else if (f.type === "relation") {
              extra = (
                <select
                  className="field-type-select"
                  value={f.options?.[0] ?? ""}
                  onChange={(e) => updateField(f.id, { options: [e.target.value] })}
                  title="关联的目标数据库"
                >
                  <option value="">选择目标数据库…</option>
                  {otherDbs.map((d) => (
                    <option key={d.name} value={d.name}>{d.name}</option>
                  ))}
                </select>
              );
            } else if (f.type === "rollup") {
              let cfg: { relationFieldId?: string; targetDb?: string; targetFieldId?: string; agg?: string } = {};
              try {
                cfg = JSON.parse(f.options?.[0] ?? "{}");
              } catch { /* ignore */ }
              const targetDb = ctx.allDatabases.find((d) => d.name === cfg.targetDb);
              extra = (
                <div className="rollup-config">
                  <select
                    className="field-type-select"
                    value={cfg.relationFieldId ?? ""}
                    onChange={(e) =>
                      updateField(f.id, { options: [JSON.stringify({ ...cfg, relationFieldId: e.target.value })] })
                    }
                  >
                    <option value="">关联字段…</option>
                    {relationFields.map((rf) => (
                      <option key={rf.id} value={rf.id}>{rf.name}</option>
                    ))}
                  </select>
                  <select
                    className="field-type-select"
                    value={cfg.targetDb ?? ""}
                    onChange={(e) =>
                      updateField(f.id, { options: [JSON.stringify({ ...cfg, targetDb: e.target.value })] })
                    }
                  >
                    <option value="">目标库…</option>
                    {otherDbs.map((d) => (
                      <option key={d.name} value={d.name}>{d.name}</option>
                    ))}
                  </select>
                  <select
                    className="field-type-select"
                    value={cfg.targetFieldId ?? ""}
                    onChange={(e) =>
                      updateField(f.id, { options: [JSON.stringify({ ...cfg, targetFieldId: e.target.value })] })
                    }
                  >
                    <option value="">目标字段…</option>
                    {(targetDb?.fields ?? []).map((tf) => (
                      <option key={tf.id} value={tf.id}>{tf.name}</option>
                    ))}
                  </select>
                  <select
                    className="field-type-select"
                    value={cfg.agg ?? "count"}
                    onChange={(e) =>
                      updateField(f.id, { options: [JSON.stringify({ ...cfg, agg: e.target.value })] })
                    }
                  >
                    <option value="count">计数</option>
                    <option value="sum">求和</option>
                    <option value="avg">平均</option>
                  </select>
                </div>
              );
            }
            return (
              <div key={f.id} className="field-editor">
                <input
                  className="modal-input field-name-input"
                  value={f.name}
                  onChange={(e) => updateField(f.id, { name: e.target.value })}
                />
                <select
                  className="field-type-select"
                  value={f.type}
                  onChange={(e) => updateField(f.id, { type: e.target.value as Field["type"] })}
                >
                  {FIELD_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
                {(f.type === "select" || f.type === "multi_select") && (
                  <input
                    className="modal-input field-options-input"
                    placeholder="选项（逗号分隔）"
                    defaultValue={(f.options ?? []).join(", ")}
                    onBlur={(e) =>
                      updateField(f.id, {
                        options: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                      })
                    }
                  />
                )}
                {extra}
                <button className="icon-btn" onClick={() => removeField(f.id)} title="删除字段">
                  <X size={13} />
                </button>
              </div>
            );
          })}
          <button
            className="db-btn"
            onClick={() =>
              onChange({
                ...data,
                fields: [...data.fields, { id: uid(), name: `字段${data.fields.length + 1}`, type: "text" }],
              })
            }
          >
            <Plus size={13} /> 添加字段
          </button>
        </div>
      </div>
    </div>
  );
}

/** 条目模板弹窗：配置模板 + 预览 + 用模板新建行 */
function TemplateConfig({
  data,
  onChange,
  onClose,
}: {
  data: DatabaseData;
  onChange: (d: DatabaseData) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(data.template ?? "");
  const [title, setTitle] = useState("新条目");

  const preview = renderTemplate(text, { title });

  const createRow = () => {
    const now = new Date().toISOString().slice(0, 19).replace("T", " ");
    const rendered = renderTemplate(text, { title });
    const row: Row = { id: uid("r"), values: { _created: now, _updated: now } };
    // 渲染结果填入第一个 text 字段
    const first = data.fields.find((f) => f.type === "text");
    if (first && rendered.trim()) row.values[first.id] = rendered.trim();
    onChange({ ...data, template: text, rows: [...data.rows, row] });
    onClose();
  };

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal db-row-modal">
        <div className="modal-header">
          <span className="modal-title">条目模板</span>
          <button className="icon-btn" onClick={onClose}><X size={15} /></button>
        </div>
        <div className="modal-body">
          <label className="row-editor-label">{`模板内容（支持 {{date}} {{time}} {{title}}、{{if:}}…{{endif}}、{{each:}}…{{endeach}}）`}</label>
          <textarea
            className="modal-input"
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="任务：{{title}}\n日期：{{date}}"
          />
          <label className="row-editor-label">{`新条目标题（{{title}} 变量）`}</label>
          <input
            className="modal-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          {text.trim() && (
            <>
              <label className="row-editor-label">预览</label>
              <div className="row-editor-readonly" style={{ whiteSpace: "pre-wrap" }}>{preview}</div>
            </>
          )}
          <div className="modal-actions">
            <button
              className="btn-primary"
              onClick={() => onChange({ ...data, template: text })}
              style={{ marginRight: 8 }}
            >
              保存模板
            </button>
            <button className="btn-secondary" onClick={createRow}>
              <Plus size={14} /> 用模板新建行
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DatabaseView({
  data,
  onChange,
  onDatabasesLoaded,
}: {
  data: DatabaseData;
  onChange: (d: DatabaseData) => void;
  onDatabasesLoaded?: (dbs: DatabaseData[]) => void;
}) {
  const [fieldManagerOpen, setFieldManagerOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<Row | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [allDatabases, setAllDatabases] = useState<DatabaseData[]>([data]);

  const ctx: CalcCtx = { allDatabases };
  const update = (next: DatabaseData) => onChange(syncActiveView(next));
  const filteredRows = applyFilters(data.rows, data.filters ?? [], data.fields, ctx, data.filterMode ?? "and");
  const visibleRows = applySort(filteredRows, data.sorts ?? data.sort, data.fields, ctx);
  const views = data.views?.length ? data.views : [snapshotView(data, "default", "默认视图")];
  const activeViewId = data.activeViewId ?? views[0].id;

  // 加载全部数据库（供关联/汇总解析）
  useEffect(() => {
    (async () => {
      try {
        const { api } = await import("../../api");
        const { loadDatabase } = await import("../../utils/database");
        const tree = await api.vaultTree();
        const dbPaths: string[] = [];
        const walk = (nodes: { path: string; kind: string; children?: any[] }[]) => {
          nodes.forEach((n) => {
            if (n.kind === "file" && n.path.startsWith("databases/") && n.path.endsWith(".json")) {
              dbPaths.push(n.path);
            }
            if (n.children) walk(n.children);
          });
        };
        walk(tree);
        const dbs = await Promise.all(dbPaths.map((p) => loadDatabase(p).catch(() => null)));
        const loaded = dbs.filter((d): d is DatabaseData => d !== null);
        setAllDatabases([data, ...loaded.filter((d) => d.name !== data.name)]);
        onDatabasesLoaded?.([data, ...loaded.filter((d) => d.name !== data.name)]);
      } catch {
        /* 静默失败 */
      }
    })();
  }, [data.name]);

  const setView = (view: ViewType) => update({ ...data, view });

  // 看板/日历视图需要 select/date 字段，若无则自动补
  const ensureGroupField = () => {
    const hasSelect = data.fields.some((f) => f.type === "select");
    if (!hasSelect) {
      const f: Field = { id: uid(), name: "状态", type: "select", options: ["待办", "进行中", "已完成"] };
      update({ ...data, fields: [...data.fields, f], boardFieldId: f.id, view: "board" });
    }
  };

  return (
    <div className="database-view">
      <div className="db-topbar">
        <input
          className="db-name-input"
          value={data.name}
          onChange={(e) => update({ ...data, name: e.target.value })}
        />
        <div className="db-views">
          {VIEWS.map((v) => (
            <button
              key={v.value}
              className={`db-view-btn ${data.view === v.value ? "active" : ""}`}
              onClick={() => {
                if (v.value === "board" && !data.fields.some(f => f.type === "select")) ensureGroupField();
                else setView(v.value);
              }}
              title={v.label}
            >
              {v.icon}
              <span>{v.label}</span>
            </button>
          ))}
        </div>
        <button className="icon-btn" title="字段管理" onClick={() => setFieldManagerOpen(true)}>
          <Settings2 size={15} />
        </button>
        <button className="icon-btn" title="条目模板" onClick={() => setTemplateOpen(true)}>
          <FileText size={15} />
        </button>
      </div>

      <div className="db-querybar">
        <label>视图
          <select value={activeViewId} onChange={e => onChange(selectSavedView(data, e.target.value))}>
            {views.map(view => <option key={view.id} value={view.id}>{view.name}</option>)}
          </select>
        </label>
        <button className="db-btn" onClick={() => {
          const name = window.prompt("新视图名称：", `${VIEWS.find(v => v.value === data.view)?.label ?? "视图"}视图`);
          if (!name?.trim()) return;
          const saved = syncActiveView(data);
          const id = uid("v");
          onChange({ ...saved, activeViewId: id, views: [...(saved.views ?? []), snapshotView(data, id, name.trim())] });
        }}>+ 新建视图</button>
        <button className="db-btn" disabled={views.length < 2} onClick={() => {
          const next = syncActiveView(data);
          const remaining = (next.views ?? []).filter(view => view.id !== activeViewId);
          onChange(selectSavedView({ ...next, views: remaining }, remaining[0].id));
        }}>删除视图</button>
        <span>{visibleRows.length} / {data.rows.length} 条</span>
      </div>
      <div className="db-querybar">
        <label>筛选逻辑
          <select value={data.filterMode ?? "and"} onChange={e => update({ ...data, filterMode: e.target.value as "and" | "or" })}>
            <option value="and">全部满足</option><option value="or">任一满足</option>
          </select>
        </label>
        <button className="db-btn" onClick={() => update({ ...data, filters: [...data.filters, { fieldId: data.fields[0]?.id ?? "", op: "contains", value: "" }] })}>+ 筛选</button>
        <button className="db-btn" onClick={() => update({ ...data, sorts: [...(data.sorts ?? (data.sort ? [data.sort] : [])), { fieldId: data.fields[0]?.id ?? "", desc: false }] })}>+ 排序</button>
      </div>
      {(data.filters ?? []).map((filter, index) => <div key={`f${index}`} className="db-querybar">
        <select aria-label="筛选字段" value={filter.fieldId} onChange={e => update({ ...data, filters: data.filters.map((item, i) => i === index ? { ...item, fieldId: e.target.value } : item) })}>
          {data.fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
        </select>
        <select aria-label="筛选条件" value={filter.op} onChange={e => update({ ...data, filters: data.filters.map((item, i) => i === index ? { ...item, op: e.target.value as FilterSpec["op"] } : item) })}>
          <option value="contains">包含</option><option value="not_contains">不包含</option>
          <option value="equals">等于</option><option value="not_equals">不等于</option>
          <option value="empty">为空</option><option value="not_empty">非空</option>
          <option value="gt">大于</option><option value="gte">大于等于</option>
          <option value="lt">小于</option><option value="lte">小于等于</option>
        </select>
        {filter.op !== "empty" && filter.op !== "not_empty" && <input aria-label="筛选值" value={filter.value ?? ""} onChange={e => update({ ...data, filters: data.filters.map((item, i) => i === index ? { ...item, value: e.target.value } : item) })} />}
        <button className="icon-btn" aria-label="删除筛选" onClick={() => update({ ...data, filters: data.filters.filter((_, i) => i !== index) })}><X size={13} /></button>
      </div>)}
      {(data.sorts ?? (data.sort ? [data.sort] : [])).map((sort, index) => <div key={`s${index}`} className="db-querybar">
        <span>排序 {index + 1}</span>
        <select aria-label="排序字段" value={sort.fieldId} onChange={e => update({ ...data, sorts: (data.sorts ?? [sort]).map((item, i) => i === index ? { ...item, fieldId: e.target.value } : item) })}>
          {data.fields.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}
        </select>
        <select aria-label="排序方向" value={sort.desc ? "desc" : "asc"} onChange={e => update({ ...data, sorts: (data.sorts ?? [sort]).map((item, i) => i === index ? { ...item, desc: e.target.value === "desc" } : item) })}>
          <option value="asc">升序</option><option value="desc">降序</option>
        </select>
        <button className="icon-btn" aria-label="删除排序" onClick={() => update({ ...data, sorts: (data.sorts ?? [sort]).filter((_, i) => i !== index), sort: undefined })}><X size={13} /></button>
      </div>)}

      {data.view === "table" && <TableView data={data} visibleRows={visibleRows} onChange={update} ctx={ctx} />}
      {data.view === "board" && (
        <BoardView data={data} visibleRows={visibleRows} onChange={update} onOpenRow={setEditingRow} ctx={ctx} />
      )}
      {data.view === "calendar" && (
        <CalendarView data={data} visibleRows={visibleRows} onOpenRow={setEditingRow} />
      )}
      {data.view === "gallery" && (
        <GalleryView data={data} visibleRows={visibleRows} onOpenRow={setEditingRow} ctx={ctx} />
      )}
      {data.view === "list" && (
        <ListView data={data} visibleRows={visibleRows} onOpenRow={setEditingRow} ctx={ctx} />
      )}

      {fieldManagerOpen && (
        <FieldManager data={data} ctx={ctx} onChange={update} onClose={() => setFieldManagerOpen(false)} />
      )}
      {templateOpen && (
        <TemplateConfig data={data} onChange={update} onClose={() => setTemplateOpen(false)} />
      )}
      {editingRow && (
        <RowEditor
          data={data}
          row={editingRow}
          ctx={ctx}
          onSave={(r) =>
            update({ ...data, rows: data.rows.map((x) => (x.id === r.id ? r : x)) })
          }
          onClose={() => setEditingRow(null)}
        />
      )}
    </div>
  );
}
