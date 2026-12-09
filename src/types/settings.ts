import type { LogLevel } from "../services/logger";

export interface CopilotVaultSettings {
  /** Absolute path to the Copilot CLI. Empty = auto-detect. */
  cliPath: string;
  /** Absolute path to standalone Node.js. Empty = auto-detect. */
  nodePath: string;
  /** Model id, or a Fusion selection encoded as `fusion:<tier>`. Empty = Copilot's default. */
  model: string;
  /** Let the CLI load the user's MCP servers, skills and custom agents from ~/.copilot. */
  loadUserConfig: boolean;
  allowNoteEditsWithoutApproval: boolean;
  /** Extra instructions appended to the system prompt for every chat. */
  customInstructions: string;
  /** Seconds to wait for the CLI to start or a session to open before giving up. */
  connectTimeoutSeconds: number;
  logLevel: LogLevel;
}

export const DEFAULT_SETTINGS: CopilotVaultSettings = {
  cliPath: "",
  nodePath: "",
  model: "",
  loadUserConfig: false,
  allowNoteEditsWithoutApproval: false,
  customInstructions: "",
  connectTimeoutSeconds: 45,
  logLevel: "info",
};

export const VIEW_TYPE_COPILOT_VAULT = "github-copilot-vault-agent-chat";
