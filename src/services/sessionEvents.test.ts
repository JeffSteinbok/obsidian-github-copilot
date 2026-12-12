import type { SessionEvent } from "@microsoft/copilot-sdk";
import { reduceEvent } from "./sessionEvents";

const assistant = { id: "assistant", role: "assistant" as const, content: "", toolCalls: [] };
const delta = (messageId: string, deltaContent: string) => ({
  type: "assistant.message_delta", data: { messageId, deltaContent },
}) as SessionEvent;

it("returns streamed segments in arrival order without mutating prior state", () => {
  const segments = new Map([["first", "start"], ["second", "next"]]);
  const update = reduceEvent([assistant], segments, delta("first", " end"));
  expect(update?.kind).toBe("assistant");
  if (update?.kind !== "assistant") throw new Error("Expected an assistant update");
  expect(update.patch(assistant)).toEqual({ content: "start end\n\nnext", status: undefined });
  expect(update.segments).toEqual(new Map([["first", "start end"], ["second", "next"]]));
  expect(segments.get("first")).toBe("start");
});

const write = { id: "write", name: "vault_append_note", status: "running" as const };
const eventBase = { id: "event", timestamp: "2026-01-01T00:00:00Z", parentId: null };

function failedWrite(code?: string) {
  return reduceEvent([{ ...assistant, streaming: true, toolCalls: [write] }], new Map(), {
    ...eventBase, type: "tool.execution_complete",
    data: { toolCallId: write.id, success: false, error: { code, message: "Write rejected" } },
  });
}

it("drops the failure details when the CLI reports a declined Vault write", () => {
  expect(failedWrite("rejected")).toEqual({ kind: "complete-tool", id: write.id, status: "declined" });
});

it.each(["EACCES", undefined])("keeps a write failure reportable despite rejection text (code %s)", (code) => {
  expect(failedWrite(code)).toMatchObject({
    kind: "complete-tool", id: write.id, status: "failed", result: "Write rejected",
    error: { kind: "tool-failed", reportable: true },
  });
});

it("suppresses an abort only during the turn with the declined Vault write", () => {
  const turn = { ...assistant, streaming: true, toolCalls: [
    { id: "read", name: "vault_read_note", status: "done" as const },
    { ...write, status: "declined" as const },
  ] };
  const idle: SessionEvent = { ...eventBase, ephemeral: true, type: "session.idle", data: { aborted: true } };
  expect(reduceEvent([turn], new Map(), idle)).toEqual({ kind: "idle", aborted: false });

  const next = { ...assistant, id: "next", streaming: true };
  expect(reduceEvent([{ ...turn, streaming: false }, next], new Map(), idle)).toEqual({ kind: "idle", aborted: true });
});
