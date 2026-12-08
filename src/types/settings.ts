export type ChatMode = "ask" | "agent";

export interface CopilotVaultSettings {
  /** Absolute path to the Copilot CLI. Empty = auto-detect. */
  cliPath: string;
  /** Model id, or a Fusion selection encoded as `fusion:<tier>`. Empty = Copilot's default. */
  model: string;
  mode: ChatMode;
  /** Let the CLI load the user's MCP servers, skills and custom agents from ~/.copilot. */
  loadUserConfig: boolean;
  /** Extra instructions appended to the system prompt for every chat. */
  customInstructions: string;
  /** Seconds to wait for the CLI to start or a session to open before giving up. */
  connectTimeoutSeconds: number;
}

export const DEFAULT_SETTINGS: CopilotVaultSettings = {
  cliPath: "",
  model: "",
  mode: "agent",
  loadUserConfig: true,
  customInstructions: "",
  connectTimeoutSeconds: 45,
};

export const VIEW_TYPE_COPILOT_VAULT = "github-copilot-vault-chat";
