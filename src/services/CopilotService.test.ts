import { App } from "obsidian";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { CopilotService } from "./CopilotService";

const make = () => {
  const store = createChatStore({ model: "", mode: "ask" });
  const service = new CopilotService(new App() as any, store, () => DEFAULT_SETTINGS);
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
  it("denies extension launches without prompting so the turn cannot stall", async () => {
    const { store, service } = make();
    const result = await (service as any).onPermission({ kind: "extension-launch", extensionName: "plugin:x" });
    expect(result.kind).toBe("denied-interactively-by-user");
    expect(store.getState().permission).toBeUndefined();
  });

  it("prompts for writes and honours 'allow for this chat'", async () => {
    const { store, service } = make();
    const pending = (service as any).onPermission({ kind: "write", fileName: "a.md" });
    await Promise.resolve();
    const prompt = store.getState().permission!;
    service.resolvePermission(prompt.id, "session");
    expect((await pending).kind).toBe("approved");
    expect((await (service as any).onPermission({ kind: "write", fileName: "b.md" })).kind).toBe("approved");
  });
});
