/** 外观设置：主题 + 自定义背景（图片/显示方式/缩放 + 遮罩颜色/透明度） */
import { useUiStore } from "../store/ui";

const BG_IMAGE_KEY = "fn-bg-image";
const BG_MODE_KEY = "fn-bg-mode";
const BG_SCALE_KEY = "fn-bg-scale";
const BG_COLOR_KEY = "fn-bg-color";
const BG_OPACITY_KEY = "fn-bg-opacity";
const THEME_BEFORE_BG_KEY = "fn-theme-before-bg";
const BG_HIDDEN_KEY = "fn-bg-hidden";

export type BgMode = "cover" | "contain" | "repeat";

/** hex (#rrggbb) → [r, g, b] */
export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

export function getBgImage(): string {
  try {
    return localStorage.getItem(BG_IMAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function getBgMode(): BgMode {
  try {
    const m = localStorage.getItem(BG_MODE_KEY);
    return m === "contain" || m === "repeat" ? m : "cover";
  } catch {
    return "cover";
  }
}

export function getBgScale(): number {
  try {
    const v = parseFloat(localStorage.getItem(BG_SCALE_KEY) || "100");
    return Number.isFinite(v) ? Math.min(300, Math.max(25, v)) / 100 : 1;
  } catch {
    return 1;
  }
}

export function getBgColor(): string {
  try {
    return localStorage.getItem(BG_COLOR_KEY) || "#1b1b1d";
  } catch {
    return "#1b1b1d";
  }
}

/** 背景图不透明度 10-100（100 = 完全显示，越低越淡） */
export function getBgOpacity(): number {
  try {
    const v = parseFloat(localStorage.getItem(BG_OPACITY_KEY) || "100");
    return Number.isFinite(v) ? Math.min(100, Math.max(10, v)) : 100;
  } catch {
    return 100;
  }
}

/** 背景是否被临时隐藏（切换到浅色/深色时保留数据但不显示） */
export function getBgHidden(): boolean {
  try {
    return localStorage.getItem(BG_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

/** 应用外观（背景图 + 不透明度；背景模式下强制中性深色主题） */
export function applyBackground() {
  const img = getBgImage();
  const hidden = getBgHidden();
  const op = getBgOpacity() / 100;

  document.body.classList.toggle("app-bg", !!img && !hidden);
  document.body.style.setProperty("--bg-img", img && !hidden ? `url("${img}")` : "none");
  document.body.style.setProperty("--bg-img-opacity", String(op));

  if (img && !hidden) {
    // 背景模式：内容区用白色底（浅色主题），让背景图清晰透出；备份原主题以便清除时恢复
    try {
      if (!localStorage.getItem(THEME_BEFORE_BG_KEY)) {
        localStorage.setItem(THEME_BEFORE_BG_KEY, useUiStore.getState().theme);
      }
    } catch {
      /* ignore */
    }
    useUiStore.getState().setTheme("light");
  }
}

/** 保存背景图（dataUrl，压缩后） */
export function setBackground(dataUrl: string) {
  try {
    localStorage.setItem(BG_IMAGE_KEY, dataUrl);
    localStorage.removeItem(BG_HIDDEN_KEY);
  } catch {
    window.dispatchEvent(new CustomEvent("fn-toast", { detail: "背景图片过大，无法保存（请用更小的图片）" }));
    return false;
  }
  applyBackground();
  return true;
}

/** 临时隐藏背景（数据保留，可随时切回）；进入背景模式前记住原主题 */
export function hideBackground() {
  const img = getBgImage();
  if (!img) return;
  try {
    localStorage.setItem(BG_HIDDEN_KEY, "1");
    if (!localStorage.getItem(THEME_BEFORE_BG_KEY)) {
      localStorage.setItem(THEME_BEFORE_BG_KEY, useUiStore.getState().theme);
    }
  } catch {
    /* ignore */
  }
  applyBackground();
}

/** 恢复显示背景（若存在） */
export function showBackground() {
  try {
    localStorage.removeItem(BG_HIDDEN_KEY);
  } catch {
    /* ignore */
  }
  applyBackground();
}

export function clearBackground() {
  try {
    localStorage.removeItem(BG_IMAGE_KEY);
    localStorage.removeItem(BG_MODE_KEY);
    localStorage.removeItem(BG_SCALE_KEY);
    localStorage.removeItem(BG_COLOR_KEY);
    localStorage.removeItem(BG_OPACITY_KEY);
    localStorage.removeItem(BG_HIDDEN_KEY);
    // 恢复进入背景模式前的主题
    const prev = localStorage.getItem(THEME_BEFORE_BG_KEY);
    localStorage.removeItem(THEME_BEFORE_BG_KEY);
    if (prev === "light" || prev === "dark") {
      useUiStore.getState().setTheme(prev);
    }
  } catch {
    /* ignore */
  }
  applyBackground();
}

export function setBgMode(mode: BgMode) {
  try {
    localStorage.setItem(BG_MODE_KEY, mode);
  } catch {
    /* ignore */
  }
  applyBackground();
}

export function setBgScale(percent: number) {
  try {
    localStorage.setItem(BG_SCALE_KEY, String(Math.round(percent)));
  } catch {
    /* ignore */
  }
  applyBackground();
}

export function setBgColor(color: string) {
  try {
    localStorage.setItem(BG_COLOR_KEY, color);
  } catch {
    /* ignore */
  }
  applyBackground();
}

export function setBgOpacity(opacity: number) {
  try {
    localStorage.setItem(BG_OPACITY_KEY, String(Math.round(Math.min(100, Math.max(10, opacity)))));
  } catch {
    /* ignore */
  }
  applyBackground();
}

/** 把大图压缩为较小的 JPEG dataUrl（限制 localStorage 占用） */
export function compressDataUrl(dataUrl: string, maxWidth = 1600, quality = 0.72): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = "#1c1c1e";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => reject(new Error("图片加载失败"));
      img.src = dataUrl;
    } catch (e) {
      reject(e);
    }
  });
}
