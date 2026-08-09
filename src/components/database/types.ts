import { evaluateFormula } from "./formula.ts";

/** 数据库字段类型 */
export type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "select"
  | "multi_select"
  | "date"
  | "checkbox"
  | "url"
  | "email"
  | "formula"
  | "relation"
  | "rollup"
  | "created_at"
  | "updated_at"
  | "person"
  | "file";

export interface Field {
  id: string;
  name: string;
  type: FieldType;
  options?: string[]; // select / multi_select 选项
}

/** 数据库视图类型 */
export type ViewType = "table" | "board" | "calendar" | "gallery" | "list";

/** 行 = id + 字段值映射 */
export interface Row {
  id: string;
  values: Record<string, unknown>;
}

export interface SortSpec {
  fieldId: string;
  desc: boolean;
}

export interface FilterSpec {
  fieldId: string;
  op: "contains" | "not_contains" | "equals" | "not_equals" | "empty" | "not_empty" | "gt" | "gte" | "lt" | "lte";
  value?: string;
}

export interface SavedView {
  id: string;
  name: string;
  type: ViewType;
  filters: FilterSpec[];
  filterMode?: "and" | "or";
  sorts: SortSpec[];
  groupBy?: string;
  boardFieldId?: string;
  calendarFieldId?: string;
}

export interface DatabaseData {
  name: string;
  fields: Field[];
  rows: Row[];
  view: ViewType;
  boardFieldId?: string; // 看板分组字段
  calendarFieldId?: string; // 日历字段
  sort?: SortSpec;
  sorts?: SortSpec[];
  filters: FilterSpec[];
  filterMode?: "and" | "or";
  groupBy?: string;
  views?: SavedView[];
  activeViewId?: string;
  template?: string; // 条目模板（新建行时渲染）
}

export const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: "text", label: "文本" },
  { value: "textarea", label: "多行文本" },
  { value: "number", label: "数字" },
  { value: "select", label: "单选" },
  { value: "multi_select", label: "多选" },
  { value: "date", label: "日期" },
  { value: "checkbox", label: "复选框" },
  { value: "url", label: "网址" },
  { value: "email", label: "邮箱" },
  { value: "formula", label: "公式" },
  { value: "relation", label: "关联" },
  { value: "rollup", label: "汇总" },
  { value: "created_at", label: "创建时间" },
  { value: "updated_at", label: "编辑时间" },
  { value: "person", label: "人员" },
  { value: "file", label: "文件" },
];

export function uid(prefix = "f"): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** 创建默认数据库 */
export function createDefaultDatabase(name: string): DatabaseData {
  return {
    name,
    fields: [
      { id: "title", name: "标题", type: "text" },
      { id: "status", name: "状态", type: "select", options: ["待办", "进行中", "已完成"] },
      { id: "date", name: "日期", type: "date" },
    ],
    rows: [],
    view: "table",
    boardFieldId: "status",
    calendarFieldId: "date",
    filters: [],
  };
}

/** 单元格显示文本 */
export function cellText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

/** 计算上下文：全部数据库（用于关联/汇总解析） */
export interface CalcCtx {
  allDatabases: DatabaseData[];
}

/** 公式求值：{字段名} 引用 + 数字/字符串运算 */
export function computeFormula(expr: string, row: Row, fields: Field[]): string {
  return evaluateFormula(expr, (name) => {
    const f = fields.find((x) => x.name.trim() === name.trim());
    if (!f) return "";
    const value = row.values[f.type === "created_at" ? "_created" : f.type === "updated_at" ? "_updated" : f.id];
    if (f.type === "number" && value !== "" && value != null) return Number(value);
    return typeof value === "number" || typeof value === "boolean" ? value : cellText(value);
  });
}

export interface RelationReference { rowId: string }

/** New relations use immutable row ids; old title-based values remain readable. */
export function relatedRows(value: unknown, database: DatabaseData): Row[] {
  const refs = Array.isArray(value) ? value : [];
  const title = database.fields.find((f) => f.id === "title") ?? database.fields[0];
  return database.rows.filter((row) => refs.some((ref) =>
    typeof ref === "object" && ref !== null && "rowId" in ref
      ? ref.rowId === row.id
      : typeof ref === "string" && ref === cellText(row.values[title?.id ?? ""])
  ));
}

/** 汇总计算：基于关联字段的目标库条目聚合 */
export function computeRollup(
  row: Row,
  field: Field,
  fields: Field[],
  ctx: CalcCtx
): string {
  try {
    const opts = JSON.parse(field.options?.[0] ?? "{}");
    const relField = fields.find((f) => f.id === opts.relationFieldId);
    if (!relField || relField.type !== "relation") return "";
    const targetDb = ctx.allDatabases.find((d) => d.name === (relField.options?.[0] || opts.targetDb));
    if (!targetDb) return "";
    const targetRows = relatedRows(row.values[relField.id], targetDb);
    const targetField = targetDb.fields.find((f) => f.id === opts.targetFieldId);
    if (opts.agg !== "count" && !targetField) return "";
    // Rollup-to-rollup chains can cycle across databases; leave them explicit until configured safely.
    if (targetField?.type === "rollup") return "#ERROR";
    const values = targetRows
      .map((r) => targetField ? cellTextFor(r, targetField, targetDb.fields, ctx) : "")
      .filter((v) => v !== "");
    const nums = values.map(Number).filter(Number.isFinite);
    switch (opts.agg) {
      case "count":
        return String(targetRows.length);
      case "count_values":
        return String(values.length);
      case "sum":
        return String(nums.reduce((a, b) => a + b, 0));
      case "avg":
        return nums.length ? String(nums.reduce((a, b) => a + b, 0) / nums.length) : "";
      case "min": return nums.length ? String(Math.min(...nums)) : "";
      case "max": return nums.length ? String(Math.max(...nums)) : "";
      default:
        return String(values.length);
    }
  } catch {
    return "";
  }
}

/** 按字段类型取显示文本（计算字段实时求值） */
export function cellTextFor(row: Row, field: Field, fields: Field[], ctx: CalcCtx): string {
  switch (field.type) {
    case "formula":
      return computeFormula(field.options?.[0] ?? "", row, fields);
    case "created_at":
      return cellText(row.values._created);
    case "updated_at":
      return cellText(row.values._updated);
    case "rollup":
      return computeRollup(row, field, fields, ctx);
    case "relation": {
      const target = ctx.allDatabases.find((d) => d.name === field.options?.[0]);
      if (!target) return Array.isArray(row.values[field.id]) && (row.values[field.id] as unknown[]).length ? "（目标数据库不可用）" : "";
      const title = target.fields.find((f) => f.id === "title") ?? target.fields[0];
      return relatedRows(row.values[field.id], target).map((r) => cellText(r.values[title?.id ?? ""]) || "（无标题）").join(", ");
    }
    default:
      return cellText(row.values[field.id]);
  }
}

/** 字段是否只读（计算/时间戳） */
export function isReadOnlyField(type: FieldType): boolean {
  return type === "formula" || type === "rollup" || type === "created_at" || type === "updated_at";
}

/** 新行：写入时间戳 */
export function newRowWithTime(id: string): Row {
  const now = new Date().toISOString().slice(0, 19).replace("T", " ");
  return { id, values: { _created: now, _updated: now } };
}

const emptyValue = (value: unknown) => value == null || value === "" || (Array.isArray(value) && value.length === 0);

function queryValue(row: Row, fieldId: string, fields: Field[], ctx: CalcCtx): unknown {
  const field = fields.find((f) => f.id === fieldId);
  if (field && (isReadOnlyField(field.type) || field.type === "relation")) return cellTextFor(row, field, fields, ctx);
  return row.values[fieldId];
}

function compareValue(a: unknown, b: unknown, field?: Field): number {
  if (field?.type === "number" || field?.type === "formula" || field?.type === "rollup" || (typeof a === "number" && typeof b === "number")) {
    const na = Number(a), nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  }
  return cellText(a).localeCompare(cellText(b), "zh-Hans-CN", { numeric: true, sensitivity: "base" });
}

/** All view types share typed filtering, including formulas, timestamps and relations. */
export function applyFilters(rows: Row[], filters: FilterSpec[], fields: Field[] = [], ctx: CalcCtx = { allDatabases: [] }, mode: "and" | "or" = "and"): Row[] {
  const active = fields.length ? filters.filter((f) => fields.some((field) => field.id === f.fieldId)) : filters;
  if (!active.length) return rows;
  return rows.filter((row) => {
    const matches = (filter: FilterSpec) => {
      const value = queryValue(row, filter.fieldId, fields, ctx);
      const text = cellText(value).toLocaleLowerCase();
      const wanted = filter.value ?? "";
      const field = fields.find((f) => f.id === filter.fieldId);
      const equal = Array.isArray(value)
        ? value.some((item) => compareValue(item, wanted, field) === 0)
        : compareValue(value, wanted, field) === 0;
      switch (filter.op) {
        case "contains": return text.includes(wanted.toLocaleLowerCase());
        case "not_contains": return !text.includes(wanted.toLocaleLowerCase());
        case "equals": return equal;
        case "not_equals": return !equal;
        case "empty": return emptyValue(value);
        case "not_empty": return !emptyValue(value);
        case "gt": case "gte": case "lt": case "lte": {
          if (emptyValue(value) || !wanted.trim()) return false;
          if (field?.type === "number" && (!Number.isFinite(Number(value)) || !Number.isFinite(Number(wanted)))) return false;
          const cmp = compareValue(value, wanted, field);
          return filter.op === "gt" ? cmp > 0 : filter.op === "gte" ? cmp >= 0 : filter.op === "lt" ? cmp < 0 : cmp <= 0;
        }
      }
    };
    return mode === "or" ? active.some(matches) : active.every(matches);
  });
}

/** Stable multi-column sorting; empty values stay last in either direction. */
export function applySort(rows: Row[], sort?: SortSpec | SortSpec[], fields: Field[] = [], ctx: CalcCtx = { allDatabases: [] }): Row[] {
  const sorts = (Array.isArray(sort) ? sort : sort ? [sort] : []).filter((s) => !fields.length || fields.some((f) => f.id === s.fieldId));
  if (!sorts.length) return rows;
  return [...rows].sort((a, b) => {
    for (const spec of sorts) {
      const va = queryValue(a, spec.fieldId, fields, ctx), vb = queryValue(b, spec.fieldId, fields, ctx);
      if (emptyValue(va) && emptyValue(vb)) continue;
      if (emptyValue(va)) return 1;
      if (emptyValue(vb)) return -1;
      const cmp = compareValue(va, vb, fields.find((f) => f.id === spec.fieldId));
      if (cmp) return spec.desc ? -cmp : cmp;
    }
    return 0;
  });
}

export function snapshotView(data: DatabaseData, id: string, name: string): SavedView {
  return { id, name, type: data.view, filters: data.filters.map((f) => ({ ...f })), sorts: (data.sorts ?? (data.sort ? [data.sort] : [])).map((s) => ({ ...s })), filterMode: data.filterMode ?? "and", groupBy: data.groupBy, boardFieldId: data.boardFieldId, calendarFieldId: data.calendarFieldId };
}

/** Persist the active view after each edit while preserving all other views. */
export function syncActiveView(data: DatabaseData): DatabaseData {
  const activeId = data.activeViewId ?? data.views?.[0]?.id ?? "default";
  const views = data.views?.length ? data.views : [snapshotView(data, activeId, "默认视图")];
  return { ...data, activeViewId: activeId, views: views.map((v) => v.id === activeId ? snapshotView(data, v.id, v.name) : v) };
}

export function selectSavedView(data: DatabaseData, id: string): DatabaseData {
  const saved = syncActiveView(data);
  const view = saved.views?.find((v) => v.id === id);
  if (!view) return saved;
  return { ...saved, activeViewId: id, view: view.type, filters: view.filters.map((f) => ({ ...f })), filterMode: view.filterMode ?? "and", sorts: view.sorts.map((s) => ({ ...s })), sort: view.sorts[0], groupBy: view.groupBy, boardFieldId: view.boardFieldId, calendarFieldId: view.calendarFieldId };
}

export function removeDatabaseField(data: DatabaseData, fieldId: string): DatabaseData {
  if (data.fields.length <= 1) return data;
  const clean = (view: SavedView): SavedView => ({ ...view, filters: view.filters.filter((f) => f.fieldId !== fieldId), sorts: view.sorts.filter((s) => s.fieldId !== fieldId), groupBy: view.groupBy === fieldId ? undefined : view.groupBy, boardFieldId: view.boardFieldId === fieldId ? undefined : view.boardFieldId, calendarFieldId: view.calendarFieldId === fieldId ? undefined : view.calendarFieldId });
  const current = clean(snapshotView(data, "", ""));
  return { ...data, fields: data.fields.filter((f) => f.id !== fieldId), rows: data.rows.map((row) => { const values = { ...row.values }; delete values[fieldId]; return { ...row, values }; }), filters: current.filters, sorts: current.sorts, sort: current.sorts[0], groupBy: current.groupBy, boardFieldId: current.boardFieldId, calendarFieldId: current.calendarFieldId, views: data.views?.map(clean) };
}
