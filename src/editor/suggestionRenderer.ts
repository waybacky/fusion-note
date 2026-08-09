import { ReactRenderer } from "@tiptap/react";
import tippy, { Instance } from "tippy.js";
import "tippy.js/dist/tippy.css";

/**
 * 创建 Suggestion 的 render 函数：ReactRenderer + tippy popup
 */
export function createSuggestionRenderer<P extends object>(
  Component: React.ComponentType<P>,
  extraProps: Partial<P> = {}
) {
  let reactRenderer: ReactRenderer | null = null;
  let popup: Instance[] | null = null;

  return {
    onStart: (props: any) => {
      reactRenderer = new ReactRenderer(Component as any, {
        props: { ...props, ...(extraProps as any) },
        editor: props.editor,
      });
      const el = reactRenderer.element;
      popup = tippy("body", {
        getReferenceClientRect: props.clientRect,
        appendTo: () => document.body,
        content: el,
        showOnCreate: true,
        interactive: true,
        trigger: "manual",
        placement: "bottom-start",
        maxWidth: 420,
      });
    },

    onUpdate: (props: any) => {
      reactRenderer?.updateProps({ ...props, ...(extraProps as any) });
      popup?.[0]?.setProps({ getReferenceClientRect: props.clientRect });
    },

    onKeyDown: (props: any) => {
      if (props.event.key === "Escape") {
        popup?.[0]?.hide();
        (extraProps as any).onEscape?.();
        return true;
      }
      return (reactRenderer?.ref as any)?.onKeyDown?.(props);
    },

    onExit: () => {
      popup?.[0]?.destroy();
      popup = null;
      reactRenderer?.destroy();
      reactRenderer = null;
    },
  };
}

export default createSuggestionRenderer;
