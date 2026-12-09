import { useEffect, useRef } from "react";
import { renderAssistantMarkdown } from "./assistantMarkdown";
import { usePlugin } from "./context";

function isElement(target: EventTarget | null): target is Element {
  return target !== null && "nodeType" in target && target.nodeType === Node.ELEMENT_NODE;
}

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
