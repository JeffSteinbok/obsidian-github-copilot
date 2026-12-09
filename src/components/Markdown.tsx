import { useEffect, useRef } from "react";
import { renderAssistantMarkdown } from "./assistantMarkdown";
import { usePlugin } from "./context";

export function Markdown({ content, streaming }: { content: string; streaming?: boolean }) {
  const { app } = usePlugin();
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef<number>();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const render = () => {
      el.replaceChildren(renderAssistantMarkdown(content));
    };
    if (streaming) {
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(render);
    } else {
      render();
    }
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current);
    };
  }, [content, streaming]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Internal links open in the workspace instead of navigating the Electron window.
    const onClick = (evt: MouseEvent) => {
      const link = (evt.target as HTMLElement).closest("a.internal-link") as HTMLAnchorElement | null;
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
