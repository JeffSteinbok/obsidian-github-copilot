import type { CopilotVaultSettings } from "../types/settings";
import { toSessionChoice } from "./models";
import type { SdkSessionOptions } from "./sdkProtocol";

export function sessionOptions(
  settings: CopilotVaultSettings, configDir: string, vaultPath?: string, invalidModel?: string,
): SdkSessionOptions {
  const lines = [
    "You are GitHub Copilot running inside Obsidian as the user's note-taking assistant.",
    "Prefer the vault_* tools for reading, searching and editing notes; they go through Obsidian's API and keep links and caches consistent.",
    "Use text_count to verify character limits on draft text instead of running a shell command.",
    "Refer to notes with vault-relative paths and use Obsidian [[wikilinks]] when linking notes in your answers.",
    `Never modify files inside the "${configDir}" folder.`,
  ];
  if (settings.customInstructions.trim()) lines.push("", settings.customInstructions.trim());
  const choice = toSessionChoice(settings.model === invalidModel ? "" : settings.model);
  return {
    ...(choice.model ? { model: choice.model } : {}),
    ...(choice.fusionTier ? { fusionTier: choice.fusionTier } : {}),
    agentMode: settings.agentMode,
    managedConnectors: settings.managedConnectors,
    workingDirectory: vaultPath,
    enableConfigDiscovery: settings.loadUserConfig,
    systemMessage: { mode: "append" as const, content: lines.join("\n") },
  };
}
