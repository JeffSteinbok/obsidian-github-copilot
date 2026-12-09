import { App, TFile } from "obsidian";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { CopilotService } from "./CopilotService";
import { Logger } from "./logger";

const bridge = vi.hoisted(() => ({
  call: vi.fn(),
  terminate: vi.fn(),
  callbacks: undefined as undefined | {
    event(sessionId: string, event: unknown): void;
    failed(error: Error): void;
    permission(request: unknown): Promise<unknown>;
    tool(name: string, args: unknown): Promise<unknown>;
  },
}));

vi.mock("./SdkBridge", () => ({
  SdkBridge: class {
    call = bridge.call;
    terminate = bridge.terminate;
    constructor(_node: string, _env: unknown, callbacks: typeof bridge.callbacks) {
      bridge.callbacks = callbacks;
    }
  },
}));

vi.mock("./cliPath", () => ({
  resolveCliPath: vi.fn(() => "/usr/bin/copilot"),
  resolveNodePath: vi.fn(() => "/usr/bin/node"),
  buildChildEnvironment: vi.fn(() => ({})),
}));

const make = () => {
  const app = new App();
  const store = createChatStore();
  const settings = { ...DEFAULT_SETTINGS, customInstructions: "Use concise notes." };
  const service = new CopilotService(app, store, () => settings, new Logger(() => "off"));
  return { app, store, settings, service };
};

beforeEach(() => {
  bridge.callbacks = undefined;
  bridge.call.mockReset().mockImplementation(async (method: string) => {
    if (method === "connect") return { version: "1.0", authenticated: true, login: "test", catalog: { models: [{ id: "auto" }] } };
    if (method === "open") return "session-1";
  });
  bridge.terminate.mockReset().mockResolvedValue(undefined);
});

it("connects once, opens a session lazily, and reuses it across turns", async () => {
  const { app, store, service } = make();
  app.workspace.getActiveFile.mockReturnValue(new TFile("Notes/Today.md"));
  await Promise.all([service.connect(), service.connect()]);
  expect(store.getState()).toMatchObject({ connection: "ready", login: "test", cliVersion: "1.0" });
  expect(bridge.call.mock.calls.filter(([method]) => method === "connect")).toHaveLength(1);
  expect(bridge.call.mock.calls.some(([method]) => method === "open")).toBe(false);

  await service.send("  Summarize  ", { includeActiveNote: true });
  expect(bridge.call).toHaveBeenCalledWith("open", expect.objectContaining({
    workingDirectory: "/vault",
    systemMessage: expect.objectContaining({ content: expect.stringContaining("Use concise notes.") }),
  }), expect.any(Array));
  expect(bridge.call).toHaveBeenCalledWith("send", "session-1", expect.stringContaining("Notes/Today.md"));
  bridge.callbacks!.event("session-1", { type: "assistant.message", data: { messageId: "a", content: "Summary" } });
  bridge.callbacks!.event("session-1", { type: "session.idle" });
  expect(store.getState().messages).toEqual([
    expect.objectContaining({ role: "user", content: "Summarize" }),
    expect.objectContaining({ role: "assistant", content: "Summary", streaming: false }),
  ]);
  await service.send("Next");
  expect(bridge.call.mock.calls.filter(([method]) => method === "open")).toHaveLength(1);
  await service.dispose();
});

it("reopens a stale session and falls back to fresh context if resume fails", async () => {
  const { store, service } = make();
  await service.connect();
  await service.send("First");
  bridge.callbacks!.event("session-1", { type: "session.idle" });
  service.markSessionStale();
  bridge.call.mockImplementation(async (method: string, ...args: unknown[]) => {
    if (method === "open" && args[2]) throw new Error("Cannot resume");
    if (method === "open") return "session-2";
  });
  await service.send("Second");
  expect(bridge.call).toHaveBeenCalledWith("close", "session-1");
  expect(bridge.call).toHaveBeenCalledWith("open", expect.any(Object), expect.any(Array), "session-1");
  expect(bridge.call).toHaveBeenCalledWith("send", "session-2", "Second");
  expect(store.getState().messages).toContainEqual(expect.objectContaining({ role: "notice", content: expect.stringContaining("fresh context") }));
  await service.dispose();
});

it("denies late callbacks after stopping and aborts the active session", async () => {
  const { store, service } = make();
  await service.connect();
  await service.send("First");
  const callbacks = bridge.callbacks!;
  await service.stop();
  expect(bridge.call).toHaveBeenCalledWith("abort", "session-1");
  expect(store.getState().busy).toBe(false);
  await expect(callbacks.permission({ kind: "write", fileName: "note.md" })).resolves.toMatchObject({ kind: "denied-interactively-by-user" });
  await expect(callbacks.tool("vault_read_note", { path: "note.md" })).rejects.toThrow(/unavailable/);
  callbacks.event("session-1", { type: "assistant.message", data: { content: "late" } });
  expect(store.getState().messages.some((message) => message.content === "late")).toBe(false);
  await service.dispose();
});

it("surfaces authentication failures and cleans up the host", async () => {
  bridge.call.mockImplementation(async (method: string) =>
    method === "connect" ? { version: "1.0", authenticated: false, catalog: { models: [] } } : undefined,
  );
  const { store, service } = make();
  await service.connect();
  expect(store.getState()).toMatchObject({ connection: "error", connectionError: expect.stringContaining("isn't signed in") });
  expect(bridge.call).toHaveBeenCalledWith("stop");
  expect(bridge.terminate).toHaveBeenCalledOnce();
});

it("invalidates the active turn when the host fails", async () => {
  const { store, service } = make();
  await service.connect();
  await service.send("Hello");
  bridge.callbacks!.failed(new Error("Host disconnected"));
  expect(store.getState()).toMatchObject({ connection: "error", connectionError: "Host disconnected", busy: false });
  expect(bridge.terminate).toHaveBeenCalledOnce();
  await service.dispose();
});

it("clears conversation state and disconnects the session on new chat", async () => {
  const { store, service } = make();
  await service.connect();
  await service.send("Hello");
  await service.newChat();
  expect(bridge.call).toHaveBeenCalledWith("abort", "session-1");
  expect(bridge.call).toHaveBeenCalledWith("close", "session-1");
  expect(store.getState()).toMatchObject({ messages: [], busy: false });
  await service.dispose();
});

it("does not send a message if the user stops while the session is opening", async () => {
  const { store, service } = make();
  let finishOpen: (session: string) => void = () => {};
  const opening = new Promise<string>((resolve) => { finishOpen = resolve; });
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "connect") return { version: "1.0", authenticated: true, catalog: { models: [] } };
    if (method === "open") return opening;
  });
  await service.connect();
  const sending = service.send("First");
  await vi.waitFor(() => expect(bridge.call).toHaveBeenCalledWith("open", expect.any(Object), expect.any(Array)));
  await service.send("Should not send while busy");
  await service.stop();
  finishOpen("session-1");
  await sending;
  expect(bridge.call.mock.calls.filter(([method]) => method === "send")).toHaveLength(0);
  expect(store.getState().busy).toBe(false);
  await service.dispose();
});

it("switches models in an open session and marks failures for a later reopen", async () => {
  const { store, service, settings } = make();
  await service.connect();
  await service.send("First");
  bridge.callbacks!.event("session-1", { type: "session.idle" });
  await service.setModel("fusion:high");
  expect(bridge.call).toHaveBeenCalledWith("model", "session-1", "auto", "high");
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "model") throw new Error("Model unavailable");
    if (method === "open") return "session-1";
  });
  await service.setModel("example");
  settings.model = "example";
  expect(store.getState().messages).toContainEqual(expect.objectContaining({
    role: "notice", content: expect.stringContaining("Model will switch on your next message"),
  }));
  await service.send("Second");
  expect(bridge.call).toHaveBeenCalledWith("close", "session-1");
  expect(bridge.call).toHaveBeenCalledWith("open", expect.objectContaining({ model: "example" }), expect.any(Array), "session-1");
  await service.dispose();
});
