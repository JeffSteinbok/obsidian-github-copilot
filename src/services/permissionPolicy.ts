import type { PermissionRequest } from "@microsoft/copilot-sdk";
import type { PermissionPrompt } from "../store/chatStore";
import { WRITE_TOOL_NAMES } from "../tools/vaultTools";
import { stringify } from "./formatValue";

type PromptInfo = Pick<PermissionPrompt, "title" | "detail" | "sessionKey">;

function describePermission(req: PermissionRequest): PromptInfo | undefined {
  switch (req.kind) {
    case "shell":
      return { title: "Run a shell command", detail: req.fullCommandText };
    case "write":
      return { title: `Edit file ${req.fileName}`, detail: req.diff || req.intention };
    case "read":
      return { title: `Read ${req.path}`, detail: req.intention };
    case "url":
      return { title: `Fetch ${req.url}`, detail: req.intention };
    case "mcp":
      return {
        title: `Use ${req.toolTitle || req.toolName} (${req.serverDisplayName || req.serverName})`,
        detail: stringify(req.args, req.serverName === "ACP agent" ? Infinity : 1500),
      };
    case "custom-tool":
      if (WRITE_TOOL_NAMES.some((name) => name === req.toolName)) {
        const args = req.args;
        const targetedEdit = typeof args === "object" && args !== null &&
          "find" in args && typeof args.find === "string" && args.find.length > 0 &&
          "replace" in args && typeof args.replace === "string" &&
          (!("content" in args) || args.content === undefined);
        const fullReplacement = req.toolName === "vault_edit_note" && !targetedEdit;
        return {
          title: fullReplacement ? "Replace entire note" : humanizeTool(req.toolName),
          detail: stringify(args, 1500),
          sessionKey: fullReplacement ? undefined : `tool:${req.toolName}`,
        };
      }
      return undefined;
    default:
      return undefined;
  }
}

export function decidePermission(
  req: PermissionRequest, { allowNoteEdits, sessionApprovals }: {
    allowNoteEdits: boolean;
    sessionApprovals: ReadonlySet<string>;
  },
): "deny" | "approve" | { prompt: PromptInfo } {
  // Extensions and other unsupported capabilities fail closed instead of blocking the turn.
  const info = describePermission(req);
  if (!info) return "deny";
  const managed = "managedApprovalRequired" in req && req.managedApprovalRequired;
  if (managed) info.sessionKey = undefined;
  if ("requestSandboxBypass" in req && req.requestSandboxBypass) {
    return "deny";
  }
  if (req.kind === "custom-tool" && info.sessionKey &&
    allowNoteEdits === true) return "approve";
  if (info.sessionKey && sessionApprovals.has(info.sessionKey)) return "approve";

  return { prompt: info };
}

export function humanizeTool(name: string): string {
  const map: Record<string, string> = {
    vault_create_note: "Create a note",
    vault_edit_note: "Edit a note",
    vault_append_note: "Append to a note",
  };
  return map[name] ?? `Run ${name}`;
}
