import { Component } from "obsidian";

export class ThinkingIndicator extends Component {
  readonly el: HTMLDivElement;
  private readonly elapsed: HTMLSpanElement;

  constructor(parent: HTMLElement) {
    super();
    this.el = parent.createDiv({ cls: "gcv-status", attr: { role: "timer" } });
    const dots = this.el.createSpan({ cls: "gcv-dots", attr: { "aria-hidden": "true" } });
    for (let index = 0; index < 8; index++) {
      dots.createSpan().setCssProps({ "--gcv-dot-delay": `${index * 75}ms` });
    }
    this.elapsed = this.el.createSpan({ text: "0s" });
  }

  onload(): void {
    const ownerWindow = this.el.ownerDocument.defaultView;
    if (!ownerWindow) return;
    const startedAt = ownerWindow.performance.now();
    const timer = ownerWindow.setInterval(() => {
      this.elapsed.textContent = `${Math.floor((ownerWindow.performance.now() - startedAt) / 1000)}s`;
    }, 250);
    this.register(() => ownerWindow.clearInterval(timer));
  }

  update(status: string): void {
    this.el.setAttribute("aria-label", status);
    this.el.title = status;
  }
}
