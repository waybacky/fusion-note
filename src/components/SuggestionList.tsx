import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

export interface SuggestionItem<T = any> {
  id: string;
  label: string;
  description?: string;
  data?: T;
}

interface Props<T> {
  items: SuggestionItem<T>[];
  command: (item: SuggestionItem<T>) => void;
  placeholder?: string;
  onCreate?: (title: string) => void;
}

export interface SuggestionRef {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean;
}

/**
 * 通用建议列表弹窗（斜杠命令 / [[链接]] 共用）
 */
function SuggestionListInner<T>(props: Props<T>, ref: React.ForwardedRef<SuggestionRef>) {
  const { items, command, placeholder, onCreate } = props;
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => setSelected(0), [items]);

  useImperativeHandle(ref, () => ({
    onKeyDown({ event }) {
      if (event.key === "ArrowUp") {
        setSelected((s) => (s - 1 + items.length) % items.length);
        return true;
      }
      if (event.key === "ArrowDown") {
        setSelected((s) => (s + 1) % items.length);
        return true;
      }
      if (event.key === "Enter") {
        const item = items[selected];
        if (item) {
          if (item.id.startsWith("__create__") && onCreate) {
            onCreate((item.data as any)?.title ?? item.label.replace(/^创建页面「|」$/g, ""));
          } else {
            command(item);
          }
        }
        return true;
      }
      return false;
    },
  }));

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>("[data-selected='true']");
    el?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  if (items.length === 0) {
    return (
      <div className="suggestion-empty">
        <span>{placeholder ?? "无匹配结果"}</span>
      </div>
    );
  }

  return (
    <ul className="suggestion-list" ref={listRef}>
      {items.map((item, i) => (
        <li
          key={item.id}
          data-selected={i === selected}
          className={i === selected ? "selected" : ""}
          onMouseEnter={() => setSelected(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            if (item.id.startsWith("__create__") && onCreate) {
              onCreate((item.data as any)?.title ?? item.label.replace(/^创建页面「|」$/g, ""));
            } else {
              command(item);
            }
          }}
        >
          <span className="suggestion-label">{item.label}</span>
          {item.description && <span className="suggestion-desc">{item.description}</span>}
        </li>
      ))}
    </ul>
  );
}

const SuggestionList = forwardRef(SuggestionListInner) as <T>(
  props: Props<T> & { ref?: React.Ref<SuggestionRef> }
) => React.ReactElement;

export default SuggestionList;
