import { App } from "obsidian";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { CopilotService } from "./CopilotService";
import { Logger } from "./logger";

const make = (settings = DEFAULT_SETTINGS) => {
  const store = createChatStore({ model: "" });
  const service = new CopilotService(new App(), store, () => settings, new Logger(() => "off"));
  store.setState({ busy: true, messages: [{ id: "a", role: "assistant", content: "", toolCalls: [], streaming: true }] as any });
  return { store, service };
};

describe("CopilotService.onEvent", () => {
  it("streams root deltas, ignores Fusion review chatter, and ends on idle", () => {
    const { store, service } = make();
    service.onEvent({ type: "assistant.message_delta", data: { messageId: "m", deltaContent: "Hel" } });
    service.onEvent({ type: "assistant.message_delta", data: { messageId: "r", deltaContent: "critique", fusion: { conversationScope: "review" } } });
    service.onEvent({ type: "assistant.message_delta", data: { messageId: "m", deltaContent: "lo" } });
    expect(store.getState().messages.at(-1)?.content).toBe("Hello");
    service.onEvent({ type: "session.idle" });
    expect(store.getState().busy).toBe(false);
    expect(store.getState().messages.at(-1)?.streaming).toBe(false);
  });

  describe("CopilotService.send", () => {
    it.each(["idle", "starting", "error"] as const)("does not submit while %s", async (connection) => {
      const { store, service } = make();
      store.setState({ connection, busy: false, messages: [] });
      const connect = vi.spyOn(service, "connect");

      await service.send("Summarize this note");

      expect(connect).not.toHaveBeenCalled();
      expect(store.getState().busy).toBe(false);
      expect(store.getState().messages).toEqual([
        expect.objectContaining({ role: "notice", content: expect.stringContaining("Wait for the Copilot CLI to connect") }),
      ]);
    });
  });

  it("tracks tool calls and hides report_intent", () => {
    const { store, service } = make();
    service.onEvent({ type: "tool.execution_start", data: { toolCallId: "i", toolName: "report_intent" } });
    service.onEvent({ type: "tool.execution_start", data: { toolCallId: "t", toolName: "vault_search", arguments: { query: "x" } } });
    service.onEvent({ type: "tool.execution_complete", data: { toolCallId: "t", success: true, result: { content: "ok" } } });
    const calls = store.getState().messages.at(-1)?.toolCalls ?? [];
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: "vault_search", status: "done", result: "ok" });
  });
});

describe("permissions", () => {
  it("skips approval for in-app note changes only when enabled", async () => {
    const edit = { kind: "custom-tool", toolName: "vault_edit_note" };
    const { store, service } = make({ ...DEFAULT_SETTINGS, allowNoteEditsWithoutApproval: true });
    for (const toolName of ["vault_create_note", "vault_edit_note", "vault_append_note"]) {
      expect(await (service as any).onPermission({ kind: "custom-tool", toolName })).toMatchObject({ kind: "approved" });
    }
    expect(store.getState().permission).toBeUndefined();

    for (const request of [
      { kind: "write", fileName: "note.md" },
      { kind: "custom-tool", toolName: "vault_edit_note", managedApprovalRequired: true },
    ]) {
      const result = (service as any).onPermission(request);
      const prompt = store.getState().permission;
      expect(prompt).toBeDefined();
      if (prompt) service.resolvePermission(prompt.id, "deny");
      expect(await result).toMatchObject({ kind: "denied-interactively-by-user" });
    }

    const defaults = make();
    const result = (defaults.service as any).onPermission(edit);
    const prompt = defaults.store.getState().permission;
    expect(prompt).toBeDefined();
    if (prompt) defaults.service.resolvePermission(prompt.id, "deny");
    expect(await result).toMatchObject({ kind: "denied-interactively-by-user" });
  });

  it("denies extension launches without prompting so the turn cannot stall", async () => {
    const { store, service } = make();
    const result = await (service as any).onPermission({ kind: "extension-launch", extensionName: "plugin:x" });
    expect(result.kind).toBe("denied-interactively-by-user");
    expect(store.getState().permission).toBeUndefined();
  });

  it("queues simultaneous requests and never grants chat-wide writes to the CLI", async () => {
    const { store, service } = make();
    const pending = (service as any).onPermission({ kind: "write", fileName: "a.md" });
    const prompt = store.getState().permission!;
    const next = (service as any).onPermission({ kind: "write", fileName: "b.md" });
    expect(store.getState().permission).toEqual(prompt);
    expect(prompt.sessionKey).toBeUndefined();
    service.resolvePermission(prompt.id, "session");
    expect((await pending).kind).toBe("approved");
    expect(store.getState().permission?.title).toContain("b.md");
    service.resolvePermission(store.getState().permission!.id, "deny");
    expect((await next).kind).toBe("denied-interactively-by-user");
    expect(store.getState().permission).toBeUndefined();
  });

  it("denies outstanding approvals when stopped", async () => {
    const { store, service } = make();
    const pending = (service as any).onPermission({ kind: "read", path: "note.md" });
    await service.stop();
    expect((await pending).kind).toBe("denied-interactively-by-user");
    expect(store.getState().permission).toBeUndefined();
  });
});
