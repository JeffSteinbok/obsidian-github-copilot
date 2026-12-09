import type { CopilotClient, PermissionRequest, PermissionRequestResult, SessionEvent, Tool } from "@microsoft/copilot-sdk";
import type { SerializedSdkError } from "./errors";
import type { FusionTier, RawCatalog } from "./models";

type SessionOptions = Parameters<CopilotClient["createSession"]>[0];
export type SdkSessionOptions = Pick<SessionOptions, "model" | "workingDirectory" | "enableConfigDiscovery" | "systemMessage"> & { fusionTier?: FusionTier };
export type ToolDefinition = Pick<Tool, "name" | "title" | "description" | "skipPermission"> & { parameters: Record<string, unknown> };
export interface SdkLaunch {
  cliPath: string;
  workingDirectory?: string;
}

export interface SdkCommands {
  connect: [[SdkLaunch], { version: string; authenticated: boolean; login?: string; catalog: RawCatalog }];
  open: [[SdkSessionOptions, ToolDefinition[], string?], string];
  send: [[string, string, number], void];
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
  { kind: "turn-end"; sessionId: string; turnId: number; error?: string; info?: SerializedSdkError } |
  { kind: "disconnected" } |
  { kind: "event"; sessionId: string; event: SessionEvent };

export function isMessage(value: unknown): value is { kind: string } {
  return typeof value === "object" && value !== null && "kind" in value && typeof value.kind === "string";
}
