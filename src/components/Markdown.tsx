import { useEffect, useRef } from "react";
import { MarkdownRenderer } from "obsidian";
import { usePlugin } from "./context";

/** Renders markdown with Obsidian's own renderer so wikilinks, callouts and code blocks match the vault. */
export function Markdown({ content, streaming }: { content: string; streaming?: boolean }) {
  const { app, component } = usePlugin();
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef<number>();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const render = () => {
      el.replaceChildren();
      void MarkdownRenderer.render(app, content, el, "", component);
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
  }, [app, component, content, streaming]);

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
