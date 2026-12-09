import { ItemView, type WorkspaceLeaf } from "obsidian";
import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ChatPanel } from "../components/ChatPanel";
import { PluginContext, type PluginContextValue } from "../components/context";
import { COPILOT_ICON } from "../icons";
import { VIEW_TYPE_COPILOT_VAULT } from "../types/settings";

export class ChatView extends ItemView {
  private root?: Root;

  constructor(leaf: WorkspaceLeaf, private readonly ctx: Omit<PluginContextValue, "component">) {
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
    this.root = createRoot(container);
    this.root.render(
      <StrictMode>
        <PluginContext.Provider value={{ ...this.ctx, component: this }}>
          <ChatPanel />
        </PluginContext.Provider>
      </StrictMode>,
    );
    void this.ctx.service.connect();
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = undefined;
  }
}
