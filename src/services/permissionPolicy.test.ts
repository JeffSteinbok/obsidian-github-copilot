import type { PermissionRequest } from "@microsoft/copilot-sdk";
import { decidePermission } from "./permissionPolicy";

const targeted = { kind: "custom-tool", toolName: "vault_edit_note", args: { find: "old", replace: "new" } };
const options = { allowNoteEdits: true, sessionApprovals: new Set(["tool:vault_edit_note"]) };

it.each([
  [{ kind: "shell", fullCommandText: "example" }, "Run a shell command"],
  [{ kind: "write", fileName: "note.md" }, "Edit file note.md"],
  [{ kind: "read", path: "note.md" }, "Read note.md"],
  [{ kind: "url", url: "https://example.com" }, "Fetch https://example.com"],
  [{ kind: "mcp", toolName: "lookup", serverName: "test" }, "Use lookup (test)"],
  [{ ...targeted, managedApprovalRequired: true }, "Edit a note"],
  [{ ...targeted, args: { content: "new" } }, "Replace entire note"],
  [{ ...targeted, args: { find: "", replace: "new" } }, "Replace entire note"],
  [{ ...targeted, args: { ...targeted.args, content: "new" } }, "Replace entire note"],
])("prompts without a reusable approval for %j", (request, title) => {
  const result = decidePermission(request as PermissionRequest, options);
  expect(result).toMatchObject({ prompt: { title } });
  if (typeof result !== "object") throw new Error("Expected a prompt");
  expect(result.prompt.sessionKey).toBeUndefined();
});

it.each([
  [{ ...targeted, requestSandboxBypass: true }, "deny"],
  [{ kind: "custom-tool", toolName: "unknown" }, "deny"],
  [{ kind: "extension" }, "deny"],
  [targeted, "approve"],
])("decides %j as %s", (request, decision) => {
  expect(decidePermission(request as PermissionRequest, options)).toBe(decision);
});

it.each([
  [false, [], { prompt: { title: "Edit a note", sessionKey: "tool:vault_edit_note" } }],
  [false, ["tool:vault_edit_note"], "approve"],
  [true, [], "approve"],
])("evaluates the opt-in (%s) and session approvals (%j) independently", (allowNoteEdits, keys, expected) => {
  const result = decidePermission(targeted as PermissionRequest, {
    allowNoteEdits, sessionApprovals: new Set(keys),
  });
  expect({ result }).toMatchObject({ result: expected });
});
