import { ItemView, type WorkspaceLeaf } from "obsidian";
import { ChatPanel } from "../components/ChatPanel";
import type { PluginContextValue } from "../components/context";
import { COPILOT_ICON } from "../icons";
import { VIEW_TYPE_COPILOT_VAULT } from "../types/settings";

export class ChatView extends ItemView {
  private panel?: ChatPanel;

  constructor(leaf: WorkspaceLeaf, private readonly ctx: PluginContextValue) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_COPILOT_VAULT;
  }

  getDisplayText(): string {
    return "GitHub Copilot Vault Agent";
  }

  getIcon(): string {
    return COPILOT_ICON;
  }

  async onOpen(): Promise<void> {
    const container = this.containerEl.children[1] as HTMLElement;
    container.empty();
    container.addClass("gcv-root");
    const update = () => this.updateStatusBarClearance(container);
    this.registerEvent(this.app.workspace.on("layout-change", update));
    this.registerEvent(this.app.workspace.on("resize", update));
    this.registerDomEvent(window, "resize", update);
    update();
    this.panel = this.addChild(new ChatPanel(container, this.ctx));
    void this.ctx.service.connect();
  }

  /** The status bar floats over the bottom-right of the window; only reserve space when this pane sits under it. */
  private updateStatusBarClearance(container: HTMLElement): void {
    const bar = container.ownerDocument.querySelector(".status-bar");
    let overlaps = false;
    if (bar) {
      const a = bar.getBoundingClientRect();
      const b = container.getBoundingClientRect();
      overlaps =
        a.width > 0 && a.height > 0 &&
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    }
    container.toggleClass("gcv-under-status-bar", overlaps);
  }

  async onClose(): Promise<void> {
    if (this.panel) this.removeChild(this.panel);
    this.panel = undefined;
  }
}
