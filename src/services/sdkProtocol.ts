import type { ConnectorMcpStatus, CopilotClient, PermissionRequest, PermissionRequestResult, SessionEvent, Tool } from "@microsoft/copilot-sdk";
import type { SerializedSdkError } from "./errors";
import type { FusionTier, ModelOption, RawCatalog } from "./models";

type SessionOptions = Parameters<CopilotClient["createSession"]>[0];
export type SdkSessionOptions = Pick<SessionOptions, "model" | "workingDirectory" | "enableConfigDiscovery" | "systemMessage"> & { fusionTier?: FusionTier; agentMode?: boolean; managedConnectors?: boolean };
export type ToolDefinition = Pick<Tool, "name" | "title" | "description" | "skipPermission"> & { parameters: Record<string, unknown> };
export interface SdkLaunch {
  cliPath: string;
  workingDirectory?: string;
  managedConnectors?: boolean;
}

export interface ConnectorInitialization {
  warning?: string;
}

export type McpServerSource = "user" | "workspace" | "plugin" | "builtin" | "managed" | "account";

export interface ConnectorDiagnostics {
  authType: string;
  discovery: "enabled" | "disabled" | "unavailable" | "error";
  accountCount?: number;
  matchingAccounts?: number;
  catalog: "checked" | "not-checked" | "error";
  connectedCount?: number;
  session: "enabled" | "disabled" | "unavailable" | "no active chat" | "error";
  sessionStatus: "checked" | "not-checked" | "error";
  sessionMcpToolsAllowed?: boolean;
  sessionAccount?: "selected" | "not selected";
  runtimeServers?: number;
  runtimeServerStates?: Partial<Record<ConnectorMcpStatus, number>>;
  cloudServers?: { name: string; state: ConnectorMcpStatus }[];
  mcpPolicyBlocked?: boolean;
  mcpStatus?: "checked" | "user-config" | "error" | "not-checked";
  mcpServerStates?: Record<string, number>;
  mcpServers?: { name: string; state: string; source?: McpServerSource }[];
}

export interface SdkCommands {
  connect: [[SdkLaunch], { version: string; authenticated: boolean; login?: string; catalog: RawCatalog }];
  connectorDiagnostics: [[string?], ConnectorDiagnostics];
  mcpSignInServers: [[string], string[]];
  mcpLogin: [[string, string], string | null];
  connectorInitialization: [[string], ConnectorInitialization];
  open: [[SdkSessionOptions, ToolDefinition[], string?], string];
  send: [[string, string, ("immediate" | undefined)?], void];
  abort: [[string], void];
  close: [[string], void];
  model: [[string, string, SdkSessionOptions["fusionTier"]], void];
  stop: [[], void];
}

interface SdkCallbacks {
  permission: [[PermissionRequest], PermissionRequestResult];
  tool: [[string, unknown], unknown];
}

export type Call<Methods> = {
  [K in keyof Methods]: Methods[K] extends [infer Args, unknown]
    ? { kind: "call"; id: number; method: K; args: Args }
    : never
}[keyof Methods];
export type Reply = { kind: "reply"; id: number } & ({ value: unknown } | { error: string; info?: SerializedSdkError });
export type ToHost = Call<SdkCommands> | Reply;
export type ToRenderer = Call<SdkCallbacks> | Reply | { kind: "ready"; nodeVersion: string } |
  { kind: "models"; options: ModelOption[] } |
  { kind: "disconnected" } |
  { kind: "event"; sessionId: string; event: SessionEvent };

export function isMessage(value: unknown): value is { kind: string } {
  return typeof value === "object" && value !== null && "kind" in value && typeof value.kind === "string";
}
