import { Notice, Plugin, type App, type WorkspaceLeaf } from "obsidian";
import { COPILOT_ICON, registerIcons } from "./icons";
import { CopilotService } from "./services/CopilotService";
import { Logger } from "./services/logger";
import { CopilotVaultSettingTab } from "./settings/SettingsTab";
import { createChatStore, type ChatStore } from "./store/chatStore";
import { DEFAULT_SETTINGS, VIEW_TYPE_COPILOT_VAULT, migrateSettings, type CopilotVaultSettings } from "./types/settings";
import { ChatView } from "./views/ChatView";

function settingsRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

function executablePaths(data: unknown) {
  const { cliPath, nodePath } = settingsRecord(data);
  return {
    cliPath: typeof cliPath === "string" ? cliPath : DEFAULT_SETTINGS.cliPath,
    nodePath: typeof nodePath === "string" ? nodePath : DEFAULT_SETTINGS.nodePath,
  };
}

export default class GitHubCopilotVaultPlugin extends Plugin {
  settings: CopilotVaultSettings = { ...DEFAULT_SETTINGS };
  store!: ChatStore;
  service!: CopilotService;
  private logger!: Logger;

  async onload(): Promise<void> {
    registerIcons();
    const saved: unknown = await this.loadData();
    const { cliPath, nodePath, ...synced } = settingsRecord(saved);
    const local: unknown = this.app.loadLocalStorage(this.pathsStorageKey);
    // Prefer current device paths, then device paths from unreleased builds, then synced paths.
    const devicePaths: unknown = local ?? this.app.loadLocalStorage("github-copilot-vault-agent:executable-paths");
    const hasLegacyPaths = cliPath !== undefined || nodePath !== undefined;
    const paths = executablePaths(devicePaths ?? { cliPath, nodePath });
    this.settings = migrateSettings({ ...synced, ...paths });
    if (local == null) this.app.saveLocalStorage(this.pathsStorageKey, paths);
    if (hasLegacyPaths) await this.saveSettings();
    this.store = createChatStore({ model: this.settings.model });
    this.logger = new Logger(() => this.settings.logLevel);
    this.service = new CopilotService(this.app, this.store, () => this.settings, this.logger, { saveDefaultModel: () => this.updateSettings({ model: "" }) });

    this.registerView(
      VIEW_TYPE_COPILOT_VAULT,
      (leaf) =>
        new ChatView(leaf, {
          app: this.app,
          pluginVersion: this.manifest.version,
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
      id: "copy-recent-diagnostics",
      name: "Copy recent diagnostics",
      callback: async () => {
        const diagnostics = this.logger.recent();
        if (!diagnostics) {
          new Notice(this.settings.logLevel === "off" ? "Diagnostic logging is off" : "No recent Copilot diagnostics");
          return;
        }
        try {
          const ownerWindow = document.defaultView;
          if (!ownerWindow) throw new Error("Clipboard window unavailable");
          await ownerWindow.navigator.clipboard.writeText(diagnostics);
          new Notice("Copied recent Copilot diagnostics");
        } catch {
          new Notice("Could not copy recent Copilot diagnostics");
        }
      },
    });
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
        await this.service.connect();
        await this.service.send(`Explain this passage:\n\n${selection}`);
      },
    });
    this.addSettingTab(new CopilotVaultSettingTab(this.app, this));
  }

  onunload(): void {
    void this.service?.dispose();
  }

  async updateSettings(patch: Partial<CopilotVaultSettings>): Promise<void> {
    const { cliPath, nodePath, ...syncedPatch } = patch;
    this.settings = { ...this.settings, ...patch };
    if (patch.logLevel === "off") this.logger.clear();
    if (cliPath !== undefined || nodePath !== undefined) {
      this.app.saveLocalStorage(this.pathsStorageKey, executablePaths(this.settings));
    }
    if (Object.keys(syncedPatch).length) await this.saveSettings();
  }

  private async saveSettings(): Promise<void> {
    const { cliPath: _cliPath, nodePath: _nodePath, ...synced } = this.settings;
    await this.saveData(synced);
  }

  private get pathsStorageKey(): string {
    return `${this.manifest.id}:executable-paths`;
  }

  private openSettings(): void {
    // Obsidian does not expose a public API for opening a specific settings tab.
    const setting: unknown = (this.app as unknown as { setting?: unknown }).setting;
    if (setting && typeof setting === "object" && "open" in setting && "openTabById" in setting &&
      typeof setting.open === "function" && typeof setting.openTabById === "function") {
      try {
        setting.open();
        setting.openTabById(this.manifest.id);
        return;
      } catch {
        // Fall back to manual navigation if the undocumented API changes.
      }
    }
    new Notice("Open Settings and select GitHub Copilot Vault Agent.");
  }

  async activateView(): Promise<void> {
    await ensureChatLeaf(this.app.workspace);
  }
}

export async function ensureChatLeaf(workspace: App["workspace"]): Promise<WorkspaceLeaf | null> {
  let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_COPILOT_VAULT)[0] ?? null;
  if (!leaf) {
    leaf = workspace.getRightLeaf(false);
    await leaf?.setViewState({ type: VIEW_TYPE_COPILOT_VAULT, active: true });
  }
  if (leaf) await workspace.revealLeaf(leaf);
  return leaf;
}
