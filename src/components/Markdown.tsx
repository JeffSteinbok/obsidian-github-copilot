import { useEffect, useRef } from "react";
import { renderAssistantMarkdown } from "./assistantMarkdown";
import { usePlugin } from "./context";

function isElement(target: EventTarget | null): target is Element {
  return target !== null && "nodeType" in target && target.nodeType === Node.ELEMENT_NODE;
}

const STREAM_RENDER_INTERVAL_MS = 100;

/** Renders sanitized assistant markdown and handles vault links. */
export function Markdown({ content, streaming }: { content: string; streaming?: boolean }) {
  const { app } = usePlugin();
  const ref = useRef<HTMLDivElement>(null);

  const cancelPending = useRef<(() => void) | undefined>(undefined);
  const latest = useRef(content);
  useEffect(() => () => {
    cancelPending.current?.();
    cancelPending.current = undefined;
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    latest.current = content;
    const render = () => {
      cancelPending.current = undefined;
      el.replaceChildren(renderAssistantMarkdown(latest.current, el.ownerDocument));
    };
    if (!streaming) {
      cancelPending.current?.();
      render();
      return;
    }
    if (!cancelPending.current) {
      const renderWindow = el.ownerDocument.defaultView ?? window;
      const timer = renderWindow.setTimeout(render, STREAM_RENDER_INTERVAL_MS);
      cancelPending.current = () => renderWindow.clearTimeout(timer);
    }
  }, [content, streaming]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Internal links open in the workspace instead of navigating the Electron window.
    const onClick = (evt: MouseEvent) => {
      const targetEl = evt.target;
      if (!isElement(targetEl)) return;
      const link = targetEl.closest("a.internal-link");
      if (!link) return;
      evt.preventDefault();
      const target = link.getAttribute("data-href") ?? link.getAttribute("href") ?? "";
      void app.workspace.openLinkText(target, "", evt.metaKey || evt.ctrlKey);
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, [app]);

  return <div ref={ref} className="gcv-markdown markdown-rendered" />;
}
