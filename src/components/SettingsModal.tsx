import { useEffect, useState } from "react";
import { X, Keyboard, Cloud, Users, Puzzle, Info, Palette, ImagePlus, Check, RefreshCw, Trash2 } from "lucide-react";
import { useUiStore } from "../store/ui";
import { useVaultStore } from "../store/vault";
import { confirmDialog } from "../utils/confirm";
import { api } from "../api";
import {
  getBgImage, getBgOpacity, getBgHidden,
  setBackground, clearBackground, setBgOpacity,
  compressDataUrl, applyBackground, hideBackground, showBackground,
} from "../utils/theme";
import SyncSettings from "./SyncSettings";
import CollabSettings from "./CollabSettings";
import ShortcutsModal from "./ShortcutsModal";
import ShortcutsSettings from "./ShortcutsSettings";
import PluginManager from "./PluginManager";

interface Props {
  onClose: () => void;
}

type Category = "appearance" | "general" | "data" | "collab" | "about";

const NAV: { id: Category; title: string; icon: React.ReactNode; color: string }[] = [
  { id: "appearance", title: "外观", icon: <Palette size={14} />, color: "#0a84ff" },
  { id: "general", title: "通用", icon: <Keyboard size={14} />, color: "#8e8e93" },
  { id: "data", title: "数据", icon: <Cloud size={14} />, color: "#ff9f0a" },
  { id: "collab", title: "协作", icon: <Users size={14} />, color: "#30d158" },
  { id: "about", title: "关于", icon: <Info size={14} />, color: "#bf5af2" },
];

const NOOP = () => {};

/**
 * 设置面板：左侧分类导航 + 右侧内容区。
 * 点击分类 → 右侧内容以"向右滑动"动画切入对应板块。
 */
export default function SettingsModal({ onClose }: Props) {
  const theme = useUiStore((s) => s.theme);
  const [cat, setCat] = useState<Category>("appearance");
  // 打开设置时确保背景状态与全局一致
  useEffect(() => {
    applyBackground();
  }, []);

  let vaultPath = "尚未打开库";
  try {
    vaultPath = localStorage.getItem("fn-vault-path") || vaultPath;
  } catch {
    /* localStorage 异常时兜底 */
  }

  return (
    <div className="modal-overlay settings-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal settings-modal settings-split-modal">
        <button className="icon-btn settings-close" onClick={onClose} title="关闭设置">
          <X size={15} />
        </button>

        <div className="settings-split">
          {/* 左侧分类导航 */}
          <nav className="settings-nav">
            {NAV.map((n) => (
              <button
                key={n.id}
                className={`settings-nav-item ${cat === n.id ? "active" : ""}`}
                onClick={() => setCat(n.id)}
              >
                <span className="settings-nav-icon" style={{ background: n.color }}>
                  {n.icon}
                </span>
                <span>{n.title}</span>
              </button>
            ))}
          </nav>

          {/* 右侧内容区（切换时向右滑动切入） */}
          <div className="settings-content">
            <div key={cat} className="settings-content-pane">
              {cat === "appearance" && (
                <AppearancePane theme={theme} />
              )}
              {cat === "general" && <GeneralPane />}
              {cat === "data" && <SyncSettings embedded onClose={NOOP} />}
              {cat === "collab" && <CollabPane />}
              {cat === "about" && (
                <AboutPane
                  vaultPath={vaultPath}
                  onSwitchVault={async () => {
                    try {
                      const { open } = await import("@tauri-apps/plugin-dialog");
                      const selected = await open({ directory: true, multiple: false });
                      if (typeof selected !== "string") return;
                      await useVaultStore.getState().openVault(selected);
                      onClose();
                    } catch (e) {
                      console.error(e);
                    }
                  }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- 外观（卡片样式：浅色/深色/自定义背景 三选一互斥） ---------- */
function AppearancePane({ theme }: { theme: string }) {
  const setTheme = useUiStore((s) => s.setTheme);
  const [bgImg, setBgImg] = useState(getBgImage());
  const [bgHidden, setBgHidden] = useState(getBgHidden());
  const [bgOpacity, setBgOpacityState] = useState(getBgOpacity());
  const [bgModal, setBgModal] = useState(false);

  // 选择浅色/深色：只隐藏背景（数据保留，可随时切回），不删除
  const pickTheme = (t: "light" | "dark") => {
    if (bgImg) {
      hideBackground();
      setBgHidden(true);
      setBgModal(false);
    }
    setTheme(t);
  };

  // 选择本地图片作为背景（压缩后存储）
  const pickImage = async () => {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        multiple: false,
        filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
      });
      if (typeof selected !== "string") return;
      const r = await api.fileImport(selected, "image");
      const small = await compressDataUrl(r.dataUrl);
      if (setBackground(small)) {
        setBgImg(small);
        setBgHidden(false);
      }
    } catch (e) {
      window.dispatchEvent(new CustomEvent("fn-toast", { detail: `背景设置失败：${e}` }));
    }
  };

  const removeImage = async () => {
    const ok = await confirmDialog("移除背景图片？");
    if (!ok) return;
    clearBackground();
    setBgImg("");
    setBgHidden(false);
    setBgOpacityState(0);
    setBgModal(false);
  };

  return (
    <div className="settings-pane-body appearance-cards-pane">
      <div className="settings-pane-title">外观</div>
      <p className="settings-pane-hint">选择应用的外观：浅色 / 深色 / 自定义背景。切换浅色或深色时自定义背景会被隐藏但保留，可随时切回。</p>
      <div className="mac-theme-cards">
        {/* 浅色 */}
        <button className={`mac-theme-card ${!bgImg || bgHidden ? (theme === "light" ? "active" : "") : ""}`} onClick={() => pickTheme("light")}>
          <div className="mac-preview mac-preview-light">
            <div className="mac-preview-toolbar" />
            <div className="mac-preview-mid">
              <div className="mac-preview-side" />
              <div className="mac-preview-main">
                <div className="mac-preview-line w80" />
                <div className="mac-preview-line w60" />
                <div className="mac-preview-line w90" />
              </div>
            </div>
          </div>
          <div className="mac-theme-label">
            <span>浅色</span>
            {(!bgImg || bgHidden) && theme === "light" && (
              <span className="mac-theme-check">
                <Check size={12} strokeWidth={3} />
              </span>
            )}
          </div>
        </button>
        {/* 深色 */}
        <button className={`mac-theme-card ${!bgImg || bgHidden ? (theme === "dark" ? "active" : "") : ""}`} onClick={() => pickTheme("dark")}>
          <div className="mac-preview mac-preview-dark">
            <div className="mac-preview-toolbar" />
            <div className="mac-preview-mid">
              <div className="mac-preview-side" />
              <div className="mac-preview-main">
                <div className="mac-preview-line w80" />
                <div className="mac-preview-line w60" />
                <div className="mac-preview-line w90" />
              </div>
            </div>
          </div>
          <div className="mac-theme-label">
            <span>深色</span>
            {(!bgImg || bgHidden) && theme === "dark" && (
              <span className="mac-theme-check">
                <Check size={12} strokeWidth={3} />
              </span>
            )}
          </div>
        </button>
        {/* 自定义背景 */}
        <button
          className={`mac-theme-card ${bgImg && !bgHidden ? "active" : ""}`}
          onClick={() => {
            if (!bgImg) return void pickImage();
            if (bgHidden) {
              showBackground();
              setBgHidden(false);
            } else {
              setBgModal(true);
            }
          }}
          title={bgImg ? (bgHidden ? "点击恢复显示自定义背景" : "点击修改背景（放大预览 / 透明度）") : "点击选择背景图片"}
        >
          <div
            className="mac-preview mac-preview-bg"
            style={bgImg ? { backgroundImage: `url("${bgImg}")`, opacity: bgOpacity / 100 } : undefined}
          >
            {!bgImg && (
              <span className="bg-preview-placeholder">
                <ImagePlus size={16} />
              </span>
            )}
          </div>
          <div className="mac-theme-label">
            <span>自定义背景</span>
            {bgImg && !bgHidden && (
              <span className="mac-theme-check">
                <Check size={12} strokeWidth={3} />
              </span>
            )}
          </div>
        </button>
      </div>

      {/* 有背景且未隐藏时：卡片下方直接显示透明度滑块（背景图显示清晰度） */}
      {bgImg && !bgHidden && (
        <div className="bg-opacity-row-inline">
          <span className="bg-opacity-label">图片清晰度</span>
          <input
            type="range"
            className="bg-opacity-slider"
            min={10}
            max={100}
            value={bgOpacity}
            onChange={(e) => {
              const v = Number(e.target.value);
              setBgOpacityState(v);
              setBgOpacity(v);
            }}
          />
          <span className="bg-opacity-value">{bgOpacity}%</span>
        </div>
      )}

      {/* 自定义背景放大编辑弹窗 */}
      {bgModal && bgImg && (
        <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && setBgModal(false)}>
          <div className="modal bg-edit-modal">
            <div className="modal-header">
              <span className="modal-title">
                <ImagePlus size={15} style={{ marginRight: 6, verticalAlign: -2 }} />
                自定义背景
              </span>
              <button className="icon-btn" onClick={() => setBgModal(false)} title="关闭">
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              <div
                className="bg-edit-preview"
                style={{ backgroundImage: `url("${bgImg}")`, opacity: bgOpacity / 100 }}
              />
              <div className="bg-edit-opacity">
                <span className="bg-opacity-label">图片清晰度</span>
                <input
                  type="range"
                  className="bg-opacity-slider"
                  min={10}
                  max={100}
                  value={bgOpacity}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setBgOpacityState(v);
                    setBgOpacity(v);
                  }}
                />
                <span className="bg-opacity-value">{bgOpacity}%</span>
              </div>
              <div className="settings-hint">
                100% 图片完全清晰显示，调低则图片逐渐变淡（透出白色底）—— 拖动实时调整
              </div>
              <div className="bg-edit-actions">
                <button className="btn-secondary" onClick={() => void pickImage()}>
                  <RefreshCw size={13} /> 更换图片
                </button>
                <button className="btn-danger" onClick={removeImage}>
                  <Trash2 size={13} /> 清除背景
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- 通用：快捷键参考 / 自定义（二级切换 + 滑动） ---------- */
function GeneralPane() {
  const [tab, setTab] = useState<"shortcuts" | "custom">("shortcuts");
  return (
    <div className="settings-pane-body">
      <div className="settings-pane-title">快捷键</div>
      <div className="pane-tabs">
        <button className={`pane-tab ${tab === "shortcuts" ? "active" : ""}`} onClick={() => setTab("shortcuts")}>
          <Keyboard size={12} /> 快捷键参考
        </button>
        <button className={`pane-tab ${tab === "custom" ? "active" : ""}`} onClick={() => setTab("custom")}>
          <Keyboard size={12} /> 快捷键自定义
        </button>
      </div>
      <div key={tab} className="settings-content-pane inner">
        {tab === "shortcuts" ? <ShortcutsModal embedded onClose={NOOP} /> : <ShortcutsSettings embedded onClose={NOOP} />}
      </div>
    </div>
  );
}

/* ---------- 协作：协作设置 / 插件管理（二级切换 + 滑动） ---------- */
function CollabPane() {
  const [tab, setTab] = useState<"collab" | "plugins">("collab");
  return (
    <div className="settings-pane-body">
      <div className="settings-pane-title">协作与扩展</div>
      <div className="pane-tabs">
        <button className={`pane-tab ${tab === "collab" ? "active" : ""}`} onClick={() => setTab("collab")}>
          <Users size={12} /> 协作设置
        </button>
        <button className={`pane-tab ${tab === "plugins" ? "active" : ""}`} onClick={() => setTab("plugins")}>
          <Puzzle size={12} /> 插件管理
        </button>
      </div>
      <div key={tab} className="settings-content-pane inner">
        {tab === "collab" ? (
          <CollabSettings embedded onClose={NOOP} currentPath={localStorage.getItem("fn-vault-path")} />
        ) : (
          <PluginManager embedded onClose={NOOP} />
        )}
      </div>
    </div>
  );
}

/* ---------- 关于 ---------- */
function AboutPane({ vaultPath, onSwitchVault }: { vaultPath: string; onSwitchVault: () => void }) {
  return (
    <div className="settings-pane-body">
      <div className="settings-pane-title">关于</div>
      <div className="about-card">
        <img src={`${import.meta.env.BASE_URL}fusion-note-logo.png`} width={48} height={48} alt="" />
        <div className="about-name">Fusion Note</div>
        <div className="about-version">v0.1.0</div>
        <p className="about-desc">融合 Notion 的结构化编辑与 Obsidian 的双向链接知识网络</p>
      </div>
      <div className="settings-about-path" title={vaultPath}>
        📁 {vaultPath}
      </div>
      <button className="btn-secondary settings-switch-vault" onClick={onSwitchVault}>
        更换笔记库
      </button>
    </div>
  );
}
