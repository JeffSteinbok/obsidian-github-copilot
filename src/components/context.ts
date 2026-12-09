import type { App } from "obsidian";
import type { CopilotService } from "../services/CopilotService";
import type { ChatStore } from "../store/chatStore";
import type { CopilotVaultSettings } from "../types/settings";

export interface PluginContextValue {
  app: App;
  pluginVersion: string;
  service: CopilotService;
  store: ChatStore;
  settings: () => CopilotVaultSettings;
  updateSettings: (patch: Partial<CopilotVaultSettings>) => Promise<void>;
  openSettings: () => void;
}
