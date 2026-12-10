import { LOG_LEVELS, type LogLevel } from "../services/logger";

export interface CopilotVaultSettings {
  settingsVersion: number;
  /** Absolute path to the Copilot CLI. Empty = auto-detect. */
  cliPath: string;
  /** Absolute path to standalone Node.js. Empty = auto-detect. */
  nodePath: string;
  /** Model id, or a Fusion selection encoded as `fusion:<tier>`. Empty = Copilot's default. */
  model: string;
  /** Opt-in to the broader Copilot CLI ACP agent. */
  agentMode: boolean;
  /** Let the CLI load the user's MCP servers from ~/.copilot. */
  loadUserConfig: boolean;
  /** Opt in to GitHub-managed connector projection in Vault mode. */
  managedConnectors: boolean;
  allowNoteEditsWithoutApproval: boolean;
  /** Extra instructions appended to the system prompt for every chat. */
  customInstructions: string;
  /** Seconds to wait for the CLI to start or a session to open before giving up. */
  connectTimeoutSeconds: number;
  logLevel: LogLevel;
}

const SETTINGS_VERSION = 1;

export const DEFAULT_SETTINGS: CopilotVaultSettings = {
  settingsVersion: SETTINGS_VERSION,
  cliPath: "",
  nodePath: "",
  model: "",
  agentMode: false,
  loadUserConfig: false,
  managedConnectors: false,
  allowNoteEditsWithoutApproval: false,
  customInstructions: "",
  connectTimeoutSeconds: 45,
  logLevel: "info",
};

export const VIEW_TYPE_COPILOT_VAULT = "github-copilot-vault-agent-chat";


export function migrateSettings(raw: Record<string, unknown>): CopilotVaultSettings {
  const settings = { ...DEFAULT_SETTINGS };
  for (const key of ["cliPath", "nodePath", "model", "customInstructions"] as const) {
    const value = raw[key];
    if (typeof value === "string") settings[key] = value;
  }
  for (const key of ["loadUserConfig", "managedConnectors", "allowNoteEditsWithoutApproval", "agentMode"] as const) {
    const value = raw[key];
    if (typeof value === "boolean") settings[key] = value;
  }
  const timeout = raw.connectTimeoutSeconds;
  if (typeof timeout === "number" && Number.isFinite(timeout)) {
    settings.connectTimeoutSeconds = Math.min(120, Math.max(10, timeout));
  }
  settings.logLevel = LOG_LEVELS.find((level) => level === raw.logLevel) ?? DEFAULT_SETTINGS.logLevel;
  return settings;
}
