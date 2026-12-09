import { Component, type App } from "obsidian";
import { renderAssistantMarkdown } from "./assistantMarkdown";

const STREAM_RENDER_INTERVAL_MS = 100;

/** Renders sanitized assistant markdown and handles vault links. */
export class Markdown extends Component {
  readonly el: HTMLDivElement;
  private latest = "";
  private cancelPending?: () => void;

  constructor(parent: HTMLElement, app: App) {
    super();
    this.el = parent.createDiv({ cls: "gcv-markdown markdown-rendered" });
    this.register(() => this.cancelPending?.());
    this.registerDomEvent(this.el, "click", (event) => {
      const target = event.target;
      // Sanitized links can originate in a different DOM realm from the view.
      if (!target || !("nodeType" in target) || target.nodeType !== 1) return;
      const link = (target as Element).closest("a.internal-link");
      if (!link) return;
      event.preventDefault();
      const href = link.getAttribute("data-href") ?? link.getAttribute("href") ?? "";
      void app.workspace.openLinkText(href, "", event.metaKey || event.ctrlKey);
    });
  }

  update(content: string, streaming?: boolean): void {
    this.latest = content;
    const render = () => {
      this.cancelPending = undefined;
      this.el.replaceChildren(renderAssistantMarkdown(this.latest, this.el.ownerDocument));
    };
    const ownerWindow = this.el.ownerDocument.defaultView;
    if (!streaming || !ownerWindow) {
      this.cancelPending?.();
      render();
    } else if (!this.cancelPending) {
      const timer = ownerWindow.setTimeout(render, STREAM_RENDER_INTERVAL_MS);
      this.cancelPending = () => ownerWindow.clearTimeout(timer);
    }
  }
}
