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
    this.panel = this.addChild(new ChatPanel(container, this.ctx));
    void this.ctx.service.connect();
  }

  async onClose(): Promise<void> {
    if (this.panel) this.removeChild(this.panel);
    this.panel = undefined;
  }
}
