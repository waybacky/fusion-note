import React, { useState } from "react";
import { NodeViewWrapper } from "@tiptap/react";
import { Video, Globe, X, Check } from "lucide-react";

interface Props {
  node: any;
  selected: boolean;
  updateAttributes: (attrs: Record<string, any>) => void;
}

/** iframe 媒体嵌入视图（视频/网页） */
const EmbedView: React.FC<Props> = ({ node, selected, updateAttributes }) => {
  const type = node.attrs.type as string;
  const url = node.attrs.url as string;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(url);

  const videoSrc = (u: string): string => {
    // YouTube
    let m = u.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]+)/);
    if (m) return `https://www.youtube.com/embed/${m[1]}`;
    // Bilibili
    m = u.match(/bilibili\.com\/video\/(BV[\w]+)/);
    if (m) return `https://player.bilibili.com/player.html?bvid=${m[1]}&page=1`;
    return u;
  };

  const save = () => {
    const v = draft.trim();
    if (v) updateAttributes({ url: v });
    setEditing(false);
  };

  return (
    <NodeViewWrapper as="div" className={`media-embed ${selected ? "selected" : ""}`} data-drag-handle={false}>
      <div className="media-embed-bar">
        {type === "video" ? <Video size={13} /> : <Globe size={13} />}
        <span className="media-embed-type">{type === "video" ? "视频" : "网页"}</span>
        <span className="media-embed-url" title={url}>{url}</span>
        <button className="media-embed-edit" onClick={() => setEditing((e) => !e)}>
          {editing ? <Check size={13} onClick={save} /> : "编辑"}
        </button>
      </div>
      {editing ? (
        <div className="media-embed-edit-row">
          <input
            className="modal-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            placeholder={type === "video" ? "视频 URL（支持 YouTube / Bilibili）" : "网页 URL"}
            autoFocus
          />
          <button className="db-btn" onClick={save}><Check size={13} /> 确定</button>
          <button className="db-btn" onClick={() => setEditing(false)}><X size={13} /></button>
        </div>
      ) : (
        <div className="media-embed-frame">
          {type === "video" ? (
            <iframe
              src={videoSrc(url)}
              title="video-embed"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <iframe src={url} title="web-embed" sandbox="allow-scripts allow-same-origin" />
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
};

export default EmbedView;
