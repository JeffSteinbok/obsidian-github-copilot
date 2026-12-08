import { Plugin, type WorkspaceLeaf } from "obsidian";
import { COPILOT_ICON, registerIcons } from "./icons";
import { CopilotService } from "./services/CopilotService";
import { CopilotVaultSettingTab } from "./settings/SettingsTab";
import { createChatStore, type ChatStore } from "./store/chatStore";
import { DEFAULT_SETTINGS, VIEW_TYPE_COPILOT_VAULT, type CopilotVaultSettings } from "./types/settings";
import { ChatView } from "./views/ChatView";

export default class GitHubCopilotVaultPlugin extends Plugin {
  settings: CopilotVaultSettings = { ...DEFAULT_SETTINGS };
  store!: ChatStore;
  service!: CopilotService;

  async onload(): Promise<void> {
    registerIcons();
    this.settings = { ...DEFAULT_SETTINGS, ...((await this.loadData()) ?? {}) };
    this.store = createChatStore({ model: this.settings.model, mode: this.settings.mode });
    this.service = new CopilotService(this.app, this.store, () => this.settings);

    this.registerView(
      VIEW_TYPE_COPILOT_VAULT,
      (leaf) =>
        new ChatView(leaf, {
          app: this.app,
          service: this.service,
          store: this.store,
          settings: () => this.settings,
          updateSettings: (patch) => this.updateSettings(patch),
          openSettings: () => this.openSettings(),
        }),
    );

    this.addRibbonIcon(COPILOT_ICON, "Open Copilot", () => void this.activateView());
    this.addCommand({ id: "open-chat", name: "Open chat", callback: () => void this.activateView() });
    this.addCommand({
      id: "new-chat",
      name: "New chat",
      callback: async () => {
        await this.activateView();
        await this.service.newChat();
      },
    });
    this.addCommand({
      id: "ask-about-selection",
      name: "Ask Copilot about selection",
      editorCallback: async (editor) => {
        const selection = editor.getSelection();
        if (!selection.trim()) return;
        await this.activateView();
        void this.service.send(`Explain this passage:\n\n${selection}`);
      },
    });
    this.addSettingTab(new CopilotVaultSettingTab(this.app, this));
  }

  async onunload(): Promise<void> {
    await this.service?.dispose();
  }

  async updateSettings(patch: Partial<CopilotVaultSettings>): Promise<void> {
    this.settings = { ...this.settings, ...patch };
    await this.saveData(this.settings);
  }

  private openSettings(): void {
    const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    setting?.open();
    setting?.openTabById(this.manifest.id);
  }

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_COPILOT_VAULT)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      await leaf?.setViewState({ type: VIEW_TYPE_COPILOT_VAULT, active: true });
    }
    if (leaf) await workspace.revealLeaf(leaf);
  }
}
