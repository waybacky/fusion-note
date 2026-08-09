import { useEffect, useMemo, useRef, useCallback, useState } from "react";
import * as d3 from "d3";
import { GraphData, GraphEdge, GraphNode } from "../api";
import { api } from "../api";
import { useVaultStore } from "../store/vault";
import { useUiStore } from "../store/ui";
import { flushEditors } from "../utils/writeQueue";
import { Loader2, Link2Off, Link2, Unlink, CircleDot, Rows3, Network, Gauge } from "lucide-react";

interface Props {
  onOpenNote: (path: string) => void;
}

type Mode = "global" | "local";
type Layout = "force" | "circle" | "hierarchy";

const COLORS = ["#2f81f7", "#e05252", "#2ea043", "#bf8700", "#8250df", "#1b7c83", "#d03592", "#57606a"];
const POS_KEY = "fn-graph-positions";

/** 图谱节点显示名：一律用文件名（与侧边栏/标签页一致） */
function fileName(p: string): string {
  return p.replace(/\.md$/i, "");
}

function colorFor(title: string): string {
  let h = 0;  for (let i = 0; i < title.length; i++) h = (h * 31 + title.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length];
}

function loadPositions(): Record<string, { x: number; y: number }> {
  try {
    return JSON.parse(localStorage.getItem(POS_KEY) || "{}");
  } catch {
    return {};
  }
}

const LAYOUTS: { value: Layout; label: string; icon: React.ReactNode }[] = [
  { value: "force", label: "力导向", icon: <Network size={13} /> },
  { value: "circle", label: "圆形", icon: <CircleDot size={13} /> },
  { value: "hierarchy", label: "层级", icon: <Rows3 size={13} /> },
];

export default function GraphView({ onOpenNote }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<GraphData | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<Mode>("global");
  const [layout, setLayout] = useState<Layout>("force");
  const [showIsolated, setShowIsolated] = useState(true);
  const [deadOpen, setDeadOpen] = useState(false);
  const [linkMode, setLinkMode] = useState(false);
  const [unlinkMode, setUnlinkMode] = useState(false);
  const unlinkModeRef = useRef(false);
  const [linkFrom, setLinkFrom] = useState<GraphNode | null>(null);
  const linkFromRef = useRef<GraphNode | null>(null);
  const draggingRef = useRef(false);
  const [hover, setHover] = useState<{
    node: GraphNode;
    x: number;
    y: number;
    content: string;
    loaded: boolean;
  } | null>(null);
  const currentPath = useVaultStore((s) => s.currentPath);
  const theme = useUiStore((s) => s.theme);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api.graphData();
      setData(d);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // 点击节点 → 弹出该笔记的对话框（加载正文摘要），不直接打开
  const openPopup = useCallback((node: GraphNode, x: number, y: number) => {
    setHover({ node, x, y, content: "", loaded: false });
    api
      .fileRead(node.path)
      .then((raw) => {
        const parsed = parseNoteBody(raw);
        setHover((h) =>
          h && h.node.path === node.path ? { ...h, content: parsed.slice(0, 300), loaded: true } : h
        );
      })
      .catch(() => setHover((h) => (h && h.node.path === node.path ? { ...h, loaded: true } : h)));
  }, []);

  // 连线模式：在 a 笔记末尾追加 [[b文件名]]（建立图谱连接）
  const connectNodes = useCallback(
    async (a: GraphNode, b: GraphNode) => {
      try {
        await flushEditors();
        const raw = await api.fileRead(a.path);
        const bName = b.path.replace(/\.md$/i, "");
        const esc = bName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`\\[\\[${esc}(?:\\||\\]\\])`).test(raw)) return; // 已存在链接
        const appended = `${raw.replace(/\s+$/, "")}\n\n[[${bName}]]\n`;
        await api.fileSave(a.path, appended);
        window.dispatchEvent(new CustomEvent("fn-reload-note", { detail: a.path }));
        await load();
      } catch (error) {
        window.dispatchEvent(new CustomEvent("fn-toast", { detail: String(error) }));
      }
    },
    [load]
  );

  // 取消连线：删除 a↔b 之间实际存在的 [[链接]]（先查 a，再查 b）
  const unlinkEdge = useCallback(
    async (a: string, b: string) => {
      try {
        await flushEditors();
        const aName = a.replace(/\.md$/i, "");
        const bName = b.replace(/\.md$/i, "");
        const escB = bName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const reB = new RegExp(`\\[\\[\\s*${escB}\\s*(?:\\|[^\\]]*)?\\]\\]`, "g");
        const rawA = await api.fileRead(a);
        if (new RegExp(`\\[\\[\\s*${escB}\\s*(?:\\|[^\\]]*)?\\]\\]`).test(rawA)) {
          await api.fileSave(a, `${rawA.replace(reB, "").replace(/\n{3,}/g, "\n\n").trim()}\n`);
          window.dispatchEvent(new CustomEvent("fn-reload-note", { detail: a }));
          await load();
          return;
        }
        const escA = aName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const reA = new RegExp(`\\[\\[\\s*${escA}\\s*(?:\\|[^\\]]*)?\\]\\]`, "g");
        const rawB = await api.fileRead(b);
        if (new RegExp(`\\[\\[\\s*${escA}\\s*(?:\\|[^\\]]*)?\\]\\]`).test(rawB)) {
          await api.fileSave(b, `${rawB.replace(reA, "").replace(/\n{3,}/g, "\n\n").trim()}\n`);
          window.dispatchEvent(new CustomEvent("fn-reload-note", { detail: b }));
          await load();
        }
      } catch (error) {
        window.dispatchEvent(new CustomEvent("fn-toast", { detail: String(error) }));
      }
    },
    [load]
  );

  // 节点点击：普通模式弹对话框；连线模式下选择/建立连接
  // 用 ref 维护选中源节点（不触发 D3 effect 重建，避免白屏/闪烁）
  const onNodeClick = useCallback(
    (d: GraphNode, x: number, y: number) => {
      if (!linkMode) {
        if (unlinkModeRef.current) return; // 取消连线模式下不响应节点点击
        openPopup(d, x, y);
        return;
      }
      const cur = linkFromRef.current;
      if (!cur) {
        linkFromRef.current = d;
        setLinkFrom(d);
      } else if (cur.path === d.path) {
        linkFromRef.current = null;
        setLinkFrom(null); // 再次点击同一节点 → 取消
      } else {
        linkFromRef.current = null;
        setLinkFrom(null);
        void connectNodes(cur, d);
      }
    },
    [linkMode, openPopup, connectNodes]
  );

  // 局部模式数据过滤
  const baseVisible = useMemo(() => {
    if (!data) return null;
    if (mode === "global") {
      if (showIsolated) return data;
      const connected = new Set<string>();
      data.edges.forEach((e) => {
        connected.add(e.from);
        connected.add(e.to);
      });
      return {
        nodes: data.nodes.filter((n) => connected.has(n.path)),
        edges: data.edges,
        dead_links: data.dead_links,
      };
    }
    if (!currentPath) return { nodes: [], edges: [], dead_links: [] as string[] };
    const keep = new Set<string>([currentPath]);
    const edges: GraphEdge[] = [];
    data.edges.forEach((e) => {
      if (e.from === currentPath || e.to === currentPath) {
        keep.add(e.from);
        keep.add(e.to);
        edges.push(e);
      }
    });
    return {
      nodes: data.nodes.filter((n) => keep.has(n.path)),
      edges,
      dead_links: [] as string[],
    };
  }, [data, mode, showIsolated, currentPath]);

  // 图谱可见数据 = 基础视图（无标签过滤）
  const visible = baseVisible;

  // 性能模式：节点数超过阈值自动启用（canvas 渲染），也可手动切换
  const PERF_AUTO = 600;
  const [perfMode, setPerfMode] = useState(false);
  const usePerf = perfMode || (visible?.nodes.length ?? 0) > PERF_AUTO;

  // D3 SVG 渲染（性能模式下跳过，改走 canvas）
  useEffect(() => {
    const svg = svgRef.current;
    const v = visible;
    if (!svg || !v) return;
    if (usePerf) return;

    const width = svg.clientWidth || 800;
    const height = svg.clientHeight || 600;

    d3.select(svg).selectAll("*").remove();

    const g = d3.select(svg).append("g");

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.1, 4])
      .on("zoom", (ev) => g.attr("transform", ev.transform));
    d3.select(svg).call(zoom as any);

    const nodes = v.nodes.map((n) => ({ ...n, x: 0, y: 0 }));
    const edges = v.edges.map((e) => ({ ...e }));
    // d3 forceLink 需要 source/target 字段：直接解析为节点对象（避免 "node not found"）
    const nodeById = new Map(nodes.map((n) => [n.path, n]));
    const linkData = v.edges
      .map((e) => ({ source: nodeById.get(e.from), target: nodeById.get(e.to) }))
      .filter((l) => l.source && l.target);
    const saved = loadPositions();
    let sim: d3.Simulation<any, undefined> | null = null;

    // 布局初始化
    if (layout === "circle") {
      const n = nodes.length || 1;
      nodes.forEach((d, i) => {
        const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
        const r = Math.min(width, height) / 2 - 60;
        d.x = width / 2 + Math.cos(angle) * r;
        d.y = height / 2 + Math.sin(angle) * r;
      });
    } else if (layout === "hierarchy") {
      // 按入度分层：0 → 左列，1 → 中列，2+ → 右列
      const maxIn = Math.max(1, ...nodes.map((n) => n.in_count || 0));
      const cols = Math.min(3, maxIn + 1);
      const layers: any[][] = Array.from({ length: cols }, () => []);
      nodes.forEach((n) => {
        const l = Math.min(cols - 1, n.in_count || 0);
        layers[l].push(n);
      });
      const colW = width / cols;
      layers.forEach((layer, li) => {
        layer.forEach((d, i) => {
          d.x = colW * li + colW / 2;
          d.y = height / 2 + ((i - (layer.length - 1) / 2) * Math.min(46, height / Math.max(1, layer.length)));
        });
      });
    } else {
      // force：优先使用保存的位置（过滤非法坐标，避免 NaN 导致节点消失）
      nodes.forEach((d, i) => {
        const p = saved[d.path];
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
          d.x = p.x;
          d.y = p.y;
        } else {
          d.x = width / 2 + ((i % 7) - 3) * 90;
          d.y = height / 2 + (Math.floor(i / 7) - 2) * 70;
        }
      });
    }

    // 边（明显的主色连线；取消连线模式下可点击删除）
    const link = g
      .append("g")
      .selectAll("line")
      .data(linkData)
      .join("line")
      .attr("stroke", "#7aa2f7")
      .attr("stroke-width", 1.5)
      .attr("stroke-opacity", 0.85)
      .style("cursor", "pointer")
      .on("click", (_ev, d: any) => {
        if (!unlinkModeRef.current) return;
        const from = d.source?.path;
        const to = d.target?.path;
        if (from && to) void unlinkEdge(from, to);
      });

    // 节点
    const node = g
      .append("g")
      .selectAll<SVGGElement, any>("g")
      .data(nodes)
      .join("g")
      .style("cursor", "pointer")
      .call(
        d3
          .drag<any, any>()
          .on("start", (ev, d: any) => {
            draggingRef.current = true;
            highlight(null); // 拖动时保持所有节点清晰可见
            if (!ev.active && layout === "force") {
              sim?.alphaTarget(0.3).restart();
            }
            d.fx = d.x;
            d.fy = d.y;
          })
          .on("drag", (ev, d: any) => {
            d.fx = ev.x;
            d.fy = ev.y;
          })
          .on("end", (ev, d: any) => {
            draggingRef.current = false;
            if (!ev.active && layout === "force") sim?.alphaTarget(0);
            d.fx = null;
            d.fy = null;
            // 保存位置
            try {
              const pos = loadPositions();
              if (Number.isFinite(d.x) && Number.isFinite(d.y)) {
                pos[d.path] = { x: d.x, y: d.y };
                localStorage.setItem(POS_KEY, JSON.stringify(pos));
              }
            } catch {
              /* ignore */
            }
          }) as any
      );

    node
      .append("circle")
      .attr("r", (d: any) => 6 + Math.min(16, Math.sqrt((d.in_count || 0) + 1) * 5))
      .attr("fill", (d: any) => (d.path === currentPath ? "#e8a33d" : colorFor(d.title)))
      .attr("stroke", theme === "dark" ? "#191919" : "#fff")
      .attr("stroke-width", 1.5);

    node
      .append("text")
      .text((d: any) => fileName(d.path))
      .attr("x", 12)
      .attr("y", 4)
      .attr("font-size", 11)
      .attr("fill", theme === "dark" ? "#c8c8c4" : "#55554f");

    // 高亮：悬停时突出连接关系，但所有节点保持清晰可见（不淡化）
    const highlight = (path: string | null) => {
      const adjacent = new Set<string>();
      if (path) {
        edges.forEach((e) => {
          if (e.from === path || e.to === path) {
            adjacent.add(e.from);
            adjacent.add(e.to);
          }
        });
      }
      node.selectAll("circle").attr("opacity", 1);
      node.selectAll("text").attr("opacity", 1);
      link
        .attr("stroke-opacity", (d: any) =>
          path && d.source?.path !== path && d.target?.path !== path ? 0.18 : 0.85
        )
        .attr("stroke", (d: any) =>
          path && (d.source?.path === path || d.target?.path === path) ? "#2f81f7" : "#7aa2f7"
        )
        .attr("stroke-width", (d: any) =>
          path && (d.source?.path === path || d.target?.path === path) ? 2.5 : 1.5
        );
    };

    node.on("mouseover", (_ev, d: any) => {
      // 拖动中不高亮（避免其他节点变淡影响定位）
      if (draggingRef.current) return;
      highlight(d.path);
    });
    node.on("mouseout", () => {
      if (draggingRef.current) return;
      highlight(null);
    });
    // 点击小球：普通模式弹对话框 / 连线模式选择连接
    node.on("click", (ev: MouseEvent, d: any) => onNodeClick(d, ev.clientX, ev.clientY));
    // 点击空白处 → 关闭对话框
    d3.select(svgRef.current).on("click", (ev: MouseEvent) => {
      if (ev.target === svgRef.current) setHover(null);
    });

    if (layout === "force") {
      sim = d3
        .forceSimulation(nodes as any)
        .force(
          "link",
          d3
            .forceLink(linkData as any)
            .id((d: any) => d.path)
            .distance(90)
            .strength(0.4)
        )
        .force("charge", d3.forceManyBody().strength(-240))
        .force("center", d3.forceCenter(width / 2, height / 2))
        .force("collide", d3.forceCollide(26));

      sim.on("tick", () => {
        link
          .attr("x1", (d: any) => d.source.x)
          .attr("y1", (d: any) => d.source.y)
          .attr("x2", (d: any) => d.target.x)
          .attr("y2", (d: any) => d.target.y);
        node.attr("transform", (d: any) => `translate(${d.x},${d.y})`);
      });
    } else {
      // 静态布局：直接定位
      link
        .attr("x1", (d: any) => d.source.x || 0)
        .attr("y1", (d: any) => d.source.y || 0)
        .attr("x2", (d: any) => d.target.x || 0)
        .attr("y2", (d: any) => d.target.y || 0);
      node.attr("transform", (d: any) => `translate(${d.x},${d.y})`);
    }

    return () => {
      sim?.stop();
    };
  }, [visible, layout, currentPath, theme, onNodeClick, unlinkEdge, usePerf]);

  // canvas 性能模式渲染（适合大图谱：节点 >600 或手动开启）
  useEffect(() => {
    const canvas = canvasRef.current;
    const v = visible;
    if (!canvas || !v) return;
    if (!usePerf) return;

    const width = canvas.clientWidth || 800;
    const height = canvas.clientHeight || 600;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const nodes = v.nodes.map((n) => ({ ...n, x: 0, y: 0 }));
    const edges = v.edges.map((e) => ({ ...e }));
    const nodeById = new Map(nodes.map((n) => [n.path, n]));
    const linkData = v.edges
      .map((e) => ({ source: nodeById.get(e.from), target: nodeById.get(e.to) }))
      .filter((l) => l.source && l.target);
    const saved = loadPositions();

    // 布局初始化（与 SVG 分支一致）
    if (layout === "circle") {
      const n = nodes.length || 1;
      nodes.forEach((d, i) => {
        const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
        const r = Math.min(width, height) / 2 - 60;
        d.x = width / 2 + Math.cos(angle) * r;
        d.y = height / 2 + Math.sin(angle) * r;
      });
    } else if (layout === "hierarchy") {
      const maxIn = Math.max(1, ...nodes.map((n) => n.in_count || 0));
      const cols = Math.min(3, maxIn + 1);
      const layers: any[][] = Array.from({ length: cols }, () => []);
      nodes.forEach((n) => {
        const l = Math.min(cols - 1, n.in_count || 0);
        layers[l].push(n);
      });
      const colW = width / cols;
      layers.forEach((layer, li) => {
        layer.forEach((d, i) => {
          d.x = colW * li + colW / 2;
          d.y = height / 2 + ((i - (layer.length - 1) / 2) * Math.min(46, height / Math.max(1, layer.length)));
        });
      });
    } else {
      nodes.forEach((d, i) => {
        const p = saved[d.path];
        if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
          d.x = p.x;
          d.y = p.y;
        } else {
          d.x = width / 2 + ((i % 7) - 3) * 90;
          d.y = height / 2 + (Math.floor(i / 7) - 2) * 70;
        }
      });
    }

    let sim: d3.Simulation<any, undefined> | null = null;
    let hoverPath: string | null = null;
    let transform = d3.zoomIdentity;

    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(transform.x, transform.y);
      ctx.scale(transform.k, transform.k);
      // 边（明显的主色连线）
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = 0.8;
      for (const e of edges) {
        const s = nodeById.get(e.from);
        const t = nodeById.get(e.to);
        if (!s || !t) continue;
        const active = hoverPath && (e.from === hoverPath || e.to === hoverPath);
        ctx.strokeStyle = active ? "#2f81f7" : "#7aa2f7";
        ctx.globalAlpha = active ? 1 : 0.8;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // 节点（放大到一定比例才绘制标签，保证大图流畅）
      const showLabel = transform.k > 0.7;
      ctx.font = "11px sans-serif";
      ctx.lineWidth = 1.5;
      for (const n of nodes) {
        const r = 6 + Math.min(16, Math.sqrt((n.in_count || 0) + 1) * 5);
        ctx.globalAlpha = 1; // 所有节点保持清晰可见
        ctx.fillStyle = n.path === currentPath ? "#e8a33d" : colorFor(n.title);
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = theme === "dark" ? "#191919" : "#fff";
        ctx.stroke();
        if (showLabel) {
          ctx.fillStyle = theme === "dark" ? "#c8c8c4" : "#55554f";
          ctx.fillText(fileName(n.path), n.x + r + 4, n.y + 4);
        }
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    };

    // 命中检测：屏幕坐标 → 最近节点
    const hitNode = (sx: number, sy: number) => {
      const wx = (sx - transform.x) / transform.k;
      const wy = (sy - transform.y) / transform.k;
      let best: any = null;
      let bestDist = 14 / transform.k;
      for (const n of nodes) {
        const dx = n.x - wx;
        const dy = n.y - wy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < bestDist) {
          bestDist = d;
          best = n;
        }
      }
      return best;
    };

    // 命中检测：屏幕坐标 → 最近连线（点到线段距离）
    const hitLink = (sx: number, sy: number) => {
      const wx = (sx - transform.x) / transform.k;
      const wy = (sy - transform.y) / transform.k;
      let best: any = null;
      let bestD = 8 / transform.k;
      for (const e of edges) {
        const s = nodeById.get(e.from);
        const t = nodeById.get(e.to);
        if (!s || !t) continue;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const len2 = dx * dx + dy * dy;
        let u = len2 ? ((wx - s.x) * dx + (wy - s.y) * dy) / len2 : 0;
        u = Math.max(0, Math.min(1, u));
        const px = s.x + u * dx;
        const py = s.y + u * dy;
        const d = Math.hypot(wx - px, wy - py);
        if (d < bestD) {
          bestD = d;
          best = e;
        }
      }
      return best;
    };

    const onMove = (ev: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const n = hitNode(ev.clientX - rect.left, ev.clientY - rect.top);
      if (n && n.path !== hoverPath) {
        hoverPath = n.path;
        draw();
      } else if (!n && hoverPath) {
        hoverPath = null;
        draw();
      }
    };
    const onClick = (ev: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      // 取消连线模式：点击连线删除该连接
      if (unlinkModeRef.current) {
        const e2 = hitLink(sx, sy);
        if (e2) void unlinkEdge(e2.from, e2.to);
        else setHover(null);
        return;
      }
      const n = hitNode(sx, sy);
      if (n) onNodeClick(n, ev.clientX, ev.clientY);
      else setHover(null); // 点击空白处关闭
    };
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("click", onClick);

    const zoom = d3
      .zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.05, 4])
      .on("zoom", (ev) => {
        transform = ev.transform;
        draw();
      });
    d3.select(canvas).call(zoom as any);

    if (layout === "force") {
      sim = d3
        .forceSimulation(nodes as any)
        .force(
          "link",
          d3.forceLink(linkData as any).id((d: any) => d.path).distance(60).strength(0.3)
        )
        .force("charge", d3.forceManyBody().strength(-120))
        .force("center", d3.forceCenter(width / 2, height / 2))
        .force("collide", d3.forceCollide(16));
      sim.on("tick", draw);
    } else {
      draw();
    }

    return () => {
      sim?.stop();
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("click", onClick);
    };
  }, [visible, layout, currentPath, theme, onNodeClick, unlinkEdge, usePerf]);

  const createDeadLink = (title: string) => {
    window.dispatchEvent(new CustomEvent("fn-create-note-title", { detail: title }));
  };

  return (
    <div className="graph-view">
      <div className="graph-toolbar">
        <div className="graph-mode">
          <button className={mode === "global" ? "active" : ""} onClick={() => setMode("global")}>
            全局图谱
          </button>
          <button
            className={mode === "local" ? "active" : ""}
            onClick={() => setMode("local")}
            disabled={!currentPath}
            title={currentPath ? "当前页面关联图谱" : "先打开一篇笔记"}
          >
            局部图谱
          </button>
        </div>
        <div className="graph-layouts">
          {LAYOUTS.map((l) => (
            <button
              key={l.value}
              className={layout === l.value ? "active" : ""}
              onClick={() => setLayout(l.value)}
              title={l.label}
            >
              {l.icon}
            </button>
          ))}
        </div>
        <label className="graph-check">
          <input type="checkbox" checked={showIsolated} onChange={(e) => setShowIsolated(e.target.checked)} />
          孤立节点
        </label>
        <button
          className={`db-btn link-btn ${linkMode ? "active" : ""}`}
          onClick={() => {
            setLinkMode((m) => {
              const next = !m;
              if (next) {
                setUnlinkMode(false);
                unlinkModeRef.current = false;
              }
              return next;
            });
            setLinkFrom(null);
            setHover(null);
          }}
          title="连线模式：点击两个小球建立连接（自动写入 [[链接]]）"
        >
          <Link2 size={13} /> 连线
        </button>
        <button
          className={`db-btn unlink-btn ${unlinkMode ? "active" : ""}`}
          onClick={() => {
            setUnlinkMode((m) => {
              const next = !m;
              unlinkModeRef.current = next;
              if (next) {
                setLinkMode(false);
                setLinkFrom(null);
              }
              return next;
            });
            setHover(null);
          }}
          title="取消连线模式：点击任意连线删除该连接"
        >
          <Unlink size={13} /> 取消连线
        </button>
        <button
          className={`db-btn dead-link-btn ${data && data.dead_links.length > 0 ? "has" : ""}`}
          onClick={() => setDeadOpen((o) => !o)}
          title="死链（被引用但页面不存在）"
        >
          <Link2Off size={13} /> 死链
          {data && data.dead_links.length > 0 && <span className="db-badge">{data.dead_links.length}</span>}
        </button>
        <button className="graph-refresh" onClick={load} title="重新加载图谱">
          <Loader2 size={14} className={loading ? "spin" : ""} />
        </button>
        <button
          className={`db-btn perf-btn ${usePerf ? "active" : ""}`}
          onClick={() => setPerfMode((p) => !p)}
          title={usePerf ? "性能模式已开启（canvas 渲染，适合大图谱）" : "开启性能模式（canvas 渲染）"}
        >
          <Gauge size={13} /> 性能
        </button>
        <div className="graph-stats">
          {visible ? `${visible.nodes.length} 节点 · ${visible.edges.length} 连接${usePerf ? " · 性能模式" : ""}` : ""}
        </div>
      </div>
      {deadOpen && data && (
        <div className="dead-links-panel">
          {data.dead_links.length === 0 && <div className="dead-links-empty">没有死链，所有链接都有对应页面 ✅</div>}
          {data.dead_links.map((t) => (
            <button key={t} className="dead-link-item" onClick={() => createDeadLink(t)} title="点击创建该页面">
              <Link2Off size={12} /> {t} <span className="dead-link-create">创建 →</span>
            </button>
          ))}
        </div>
      )}
      <div className="graph-canvas">
        {linkMode && (
          <div className="graph-link-hint">
            {linkFrom
              ? `已选择「${fileName(linkFrom.path)}」→ 点击目标小球完成连线（再次点击该球取消）`
              : "连线模式：点击第一个小球作为起点"}
          </div>
        )}
        {unlinkMode && (
          <div className="graph-link-hint unlink">
            取消连线模式：点击任意连线删除该连接（再次点击「取消连线」退出）
          </div>
        )}
        {loading && <div className="graph-loading">加载图谱…</div>}
        {!loading && visible && visible.nodes.length === 0 && (
          <div className="graph-loading">暂无图谱数据 —— 创建笔记并用 [[链接]] 建立连接</div>
        )}
        <svg
          ref={svgRef}
          className="graph-svg"
          style={{ display: usePerf ? "none" : "block" }}
        />
        <canvas
          ref={canvasRef}
          className="graph-svg graph-canvas-perf"
          style={{ display: usePerf ? "block" : "none" }}
        />
        {hover && (
          <div
            className="graph-hover-popup"
            style={{
              left: Math.min(hover.x, (svgRef.current?.clientWidth ?? 400) - 240),
              top: Math.min(hover.y, (svgRef.current?.clientHeight ?? 300) - 160),
            }}
          >
            <button className="ghp-close" onClick={() => setHover(null)} title="关闭">
              ✕
            </button>
            <div className="ghp-title">{fileName(hover.node.path)}</div>
            <div className="ghp-content">
              {hover.loaded ? hover.content || "（无正文内容）" : "加载中…"}
            </div>
            <button
              className="ghp-open"
              onClick={() => {
                onOpenNote(hover.node.path);
                setHover(null);
              }}
            >
              打开笔记 →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 解析笔记正文（跳过 front matter） */
function parseNoteBody(raw: string): string {
  if (raw.startsWith("---")) {
    const end = raw.indexOf("\n---");
    if (end >= 0) return raw.slice(end + 4).replace(/^\n+/, "");
  }
  return raw;
}
