import { Plugin, type WorkspaceLeaf } from "obsidian";
import { COPILOT_ICON, registerIcons } from "./icons";
import { CopilotService } from "./services/CopilotService";
import { CopilotVaultSettingTab } from "./settings/SettingsTab";
import { createChatStore, type ChatStore } from "./store/chatStore";
import { DEFAULT_SETTINGS, VIEW_TYPE_COPILOT_VAULT, type CopilotVaultSettings } from "./types/settings";
import { ChatView } from "./views/ChatView";

function executablePaths(data: Partial<CopilotVaultSettings> | null) {
  return {
    cliPath: typeof data?.cliPath === "string" ? data.cliPath : DEFAULT_SETTINGS.cliPath,
    nodePath: typeof data?.nodePath === "string" ? data.nodePath : DEFAULT_SETTINGS.nodePath,
  };
}

export default class GitHubCopilotVaultPlugin extends Plugin {
  settings: CopilotVaultSettings = { ...DEFAULT_SETTINGS };
  store!: ChatStore;
  service!: CopilotService;

  async onload(): Promise<void> {
    registerIcons();
    const { cliPath, nodePath, ...synced } = await this.loadData() ?? {};
    const local = this.app.loadLocalStorage(this.pathsStorageKey);
    const previousLocal = local ?? this.app.loadLocalStorage("github-copilot-vault:executable-paths");
    const hasLegacyPaths = cliPath !== undefined || nodePath !== undefined;
    const paths = executablePaths(previousLocal ?? { cliPath, nodePath });
    this.settings = { ...DEFAULT_SETTINGS, ...synced, ...paths };
    if (local == null) this.app.saveLocalStorage(this.pathsStorageKey, paths);
    if (hasLegacyPaths) await this.saveData(synced);
    this.store = createChatStore({ model: this.settings.model });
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

    this.addRibbonIcon(COPILOT_ICON, "Open GitHub Copilot Vault Agent", () => void this.activateView());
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
      name: "Ask about selection",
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
    const { cliPath, nodePath, ...syncedPatch } = patch;
    this.settings = { ...this.settings, ...patch };
    if (cliPath !== undefined || nodePath !== undefined) {
      this.app.saveLocalStorage(this.pathsStorageKey, executablePaths(this.settings));
    }
    if (Object.keys(syncedPatch).length) {
      const { cliPath: _cliPath, nodePath: _nodePath, ...synced } = this.settings;
      await this.saveData(synced);
    }
  }

  private get pathsStorageKey(): string {
    return `${this.manifest.id}:executable-paths`;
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
