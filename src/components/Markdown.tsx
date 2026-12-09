import { useEffect, useRef } from "react";
import { renderAssistantMarkdown } from "./assistantMarkdown";
import { usePlugin } from "./context";

/** Renders markdown with Obsidian's own renderer so wikilinks, callouts and code blocks match the vault. */
export function Markdown({ content, streaming }: { content: string; streaming?: boolean }) {
  const { app } = usePlugin();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const render = () => {
      el.replaceChildren(renderAssistantMarkdown(content, el.ownerDocument));
    };
    if (!streaming) {
      render();
      return;
    }
    const renderWindow = el.ownerDocument.defaultView ?? window;
    const frame = renderWindow.requestAnimationFrame(render);
    return () => renderWindow.cancelAnimationFrame(frame);
  }, [content, streaming]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Internal links open in the workspace instead of navigating the Electron window.
    const onClick = (evt: MouseEvent) => {
      const targetEl = evt.target;
      if (!(targetEl instanceof (el.ownerDocument.defaultView ?? window).Element)) return;
      const link = targetEl.closest<HTMLAnchorElement>("a.internal-link");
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
