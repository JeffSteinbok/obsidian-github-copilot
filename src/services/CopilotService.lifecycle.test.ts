import { App, TFile } from "../__mocks__/obsidian";
import { createChatStore } from "../store/chatStore";
import { createVaultTools } from "../tools/vaultTools";
import { DEFAULT_SETTINGS } from "../types/settings";
import { CopilotService, TimeoutError, type CopilotDependencies } from "./CopilotService";
import { failure, SdkFailure } from "./errors";
import { Logger } from "./logger";

type CreateBridge = CopilotDependencies["createBridge"];
type BridgeCallbacks = Omit<Parameters<CreateBridge>[2], "event" | "permission" | "disconnected"> & {
  event(sessionId: string, event: unknown): void;
  permission(request: unknown): Promise<unknown>;
  disconnected: () => void;
};

const bridge = {
  call: vi.fn(),
  terminate: vi.fn(),
  callbacks: undefined as BridgeCallbacks | undefined,
};

const resolveCliPath = vi.fn<CopilotDependencies["resolveCli"]>(() => ({ path: "/usr/bin/copilot" }));
const resolveNodePath = vi.fn<CopilotDependencies["resolveNode"]>(() => ({ path: "/usr/bin/node" }));
const createBridge = vi.fn<CreateBridge>((_node, _env, callbacks) => {
  bridge.callbacks = { ...callbacks, disconnected: () => callbacks.disconnected?.() };
  return { call: bridge.call, terminate: bridge.terminate, canStop: true, startupHint: undefined, nodeVersion: "24.1.0" };
});

const make = (deps: Partial<CopilotDependencies> = {}) => {
  const app = new App();
  const store = createChatStore();
  const settings = { ...DEFAULT_SETTINGS, customInstructions: "Use concise notes." };
  const saveModel = vi.fn(async () => { settings.model = ""; });
  const logger = new Logger(() => "off");
  const log = vi.spyOn(logger, "log");
  const service = new CopilotService(app as unknown as import("obsidian").App, store, () => settings, logger, {
    saveDefaultModel: saveModel, createBridge, resolveCli: resolveCliPath, resolveNode: resolveNodePath, ...deps,
  });
  return { app, store, settings, service, log, saveModel };
};

beforeEach(() => {
  bridge.callbacks = undefined;
  createBridge.mockClear();
  resolveCliPath.mockClear();
  resolveNodePath.mockClear();
  bridge.call.mockReset().mockImplementation(async (method: string) => {
    if (method === "connect") return { version: "1.0", authenticated: true, login: "test", catalog: { models: [{ id: "auto" }] } };
    if (method === "open") return "session-1";
  });
  bridge.terminate.mockReset().mockResolvedValue(undefined);
});

it("sends in-flight SDK messages using immediate steering", async () => {
  const { store, service } = make();
  await service.connect();
  await service.send("First");
  expect(await service.send("Change direction")).toBe(true);
  expect(bridge.call).toHaveBeenCalledWith("send", "session-1", "Change direction", "immediate");
  expect(store.getState().messages).toContainEqual(expect.objectContaining({
    role: "user", content: "Change direction", delivery: "steering",
  }));
  expect(store.getState().busy).toBe(true);
  await service.dispose();
});

it("queues ACP follow-ups until the active response finishes, and cancels unsent ones on stop", async () => {
  const { store, service, settings } = make();
  settings.agentMode = true;
  await service.connect();
  await service.send("First");
  await service.send("Follow-up");
  await service.send("Cancel this");
  expect(bridge.call).not.toHaveBeenCalledWith("send", "session-1", "Follow-up");
  expect(store.getState().messages).toContainEqual(expect.objectContaining({ content: "Follow-up", delivery: "queued" }));
  bridge.callbacks!.event("session-1", { type: "session.idle", data: {} });
  await vi.waitFor(() => expect(bridge.call).toHaveBeenCalledWith("send", "session-1", "Follow-up"));
  expect(store.getState().messages).toContainEqual(expect.objectContaining({ content: "Follow-up", delivery: "sent" }));
  await service.stop();
  expect(store.getState().messages).toContainEqual(expect.objectContaining({ content: "Cancel this", delivery: "not-sent" }));
  expect(bridge.call).not.toHaveBeenCalledWith("send", "session-1", "Cancel this");
  await service.dispose();
});

it("retains a failed steering message as not sent", async () => {
  const { store, service } = make();
  await service.connect();
  await service.send("First");
  bridge.call.mockImplementation(async (method: string, ...args: unknown[]) => {
    if (method === "send" && args[2] === "immediate") throw new Error("steering unavailable");
  });
  expect(await service.send("Try this")).toBe(false);
  expect(store.getState().messages).toContainEqual(expect.objectContaining({ content: "Try this", delivery: "not-sent" }));
  expect(store.getState().messages).toContainEqual(expect.objectContaining({ content: expect.stringContaining("Could not send steering") }));
  await service.dispose();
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
    systemMessage: expect.objectContaining({ content: expect.stringContaining("Use text_count") }),
  }), expect.arrayContaining([expect.objectContaining({ name: "text_count", skipPermission: true })]));
  expect(bridge.call).toHaveBeenCalledWith("open", expect.objectContaining({
    systemMessage: expect.objectContaining({ content: expect.stringContaining("Use concise notes.") }),
  }), expect.any(Array));
  await expect(bridge.callbacks!.tool("text_count", { text: "123", maxCharacters: 2 })).resolves.toBe(
    '{"characters":3,"utf16CodeUnits":3,"maxCharacters":2,"withinLimit":false,"withinUtf16Limit":false}',
  );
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

it("shows ACP open errors locally without logging their details", async () => {
  const { store, service, settings, log } = make();
  settings.agentMode = true;
  await service.connect();
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "open") throw new SdkFailure("Specific agent error", { phase: "open", rpcCode: -32603 });
  });
  await service.send("Hello");
  expect(store.getState().messages.at(-1)?.content).toContain("Specific agent error");
  expect(JSON.stringify(log.mock.calls)).not.toContain("Specific agent error");
  await service.dispose();
});

it("shows a connector initialization warning without blocking the chat", async () => {
  const { store, service, settings } = make();
  settings.managedConnectors = true;
  settings.loadUserConfig = true;
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "connect") return { version: "1.0", authenticated: true, catalog: { models: [] } };
    if (method === "open") return "session-1";
    if (method === "connectorInitialization") return { warning: "Cloud connectors are disabled." };
  });
  await service.connect();
  await service.send("Hello");
  expect(bridge.call).toHaveBeenCalledWith("connect", expect.objectContaining({ managedConnectors: true }));
  expect(bridge.call).toHaveBeenCalledWith("send", "session-1", "Hello");
  expect(store.getState().messages).toContainEqual(expect.objectContaining({ role: "notice", content: "Cloud connectors are disabled." }));
  await service.dispose();
});

it("reports connector diagnostics for the active chat without logging identifiers", async () => {
  const { service, log } = make();
  await expect(service.connectorDiagnostics()).rejects.toThrow("not connected");
  await service.connect();
  await service.send("Hello");
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "connectorDiagnostics") return {
      authType: "user", discovery: "enabled", accountCount: 1, matchingAccounts: 1,
      catalog: "checked", connectedCount: 1, session: "enabled", sessionStatus: "checked",
      sessionAccount: "selected", runtimeServers: 1, runtimeServerStates: { connected: 1 },
      cloudServers: [{ name: "private-connector", state: "connected" }],
      mcpServers: [{ name: "private-server", state: "disabled", source: "user" }],
    };
  });
  expect(await service.connectorDiagnostics()).toMatchObject({ connectedCount: 1 });
  expect(bridge.call).toHaveBeenCalledWith("connectorDiagnostics", "session-1");
  expect(log).toHaveBeenCalledWith("debug", "connectors.diagnostics", expect.objectContaining({ connectedCount: 1 }));
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-(connector|server)/);
  await service.dispose();
});

it("restricts sign-in to the current idle Vault chat and never logs the browser URL", async () => {
  const { service, settings, log } = make();
  await expect(service.mcpSignInServers()).rejects.toThrow("Open a Vault chat first");
  settings.loadUserConfig = true;
  await service.connect();
  await service.send("Hello");
  await expect(service.mcpSignInServers()).rejects.toThrow("unavailable");
  bridge.callbacks!.event("session-1", { type: "session.idle" });
  const open = vi.fn();
  const owner = { open } as unknown as Window;
  bridge.call.mockResolvedValueOnce(["Docs"]);
  const [server] = await service.mcpSignInServers();
  bridge.call.mockResolvedValueOnce(null);
  expect(await server.start()).toBeNull();
  bridge.call.mockResolvedValueOnce("https://example.invalid/private");
  const login = await server.start();
  expect(bridge.call).toHaveBeenCalledWith("mcpLogin", "session-1", "Docs");
  expect(login?.origin).toEqual("https://example.invalid");
  expect(open).not.toHaveBeenCalled();
  login?.open(owner);
  expect(open).toHaveBeenCalledWith("https://example.invalid/private", "_blank", "noopener,noreferrer");
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|Docs/);
  settings.loadUserConfig = false;
  await expect(server.start()).rejects.toThrow("unavailable");
  settings.loadUserConfig = true;
  await service.newChat();
  expect(() => login?.open(owner)).toThrow("unavailable");
  expect(open).toHaveBeenCalledOnce();
  await service.dispose();
});

it("uses ACP model updates only when Agent mode is active", async () => {
  const { service, store, settings } = make();
  await service.connect();
  const models = [{ value: "auto", label: "Auto", group: "auto" as const }];
  bridge.callbacks!.models?.(models);
  expect(store.getState().models).not.toEqual(models);
  settings.agentMode = true;
  bridge.callbacks!.models?.(models);
  expect(store.getState().models).toEqual(models);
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
  await expect(callbacks.permission({ kind: "write", fileName: "note.md" })).resolves.toMatchObject({ kind: "reject" });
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
  expect(store.getState()).toMatchObject({ connection: "error", connectionError: { kind: "not-signed-in" }, nodeVersion: "24.1.0" });
  expect(bridge.call).toHaveBeenCalledWith("stop");
  expect(bridge.terminate).toHaveBeenCalledOnce();
});

it("invalidates the active turn when the host fails", async () => {
  const { store, service } = make();
  await service.connect();
  await service.send("Hello");
  bridge.callbacks!.event("session-1", { type: "assistant.message_delta", data: { deltaContent: "Partial" } });
  bridge.callbacks!.failed(failure("host-exited"));
  expect(store.getState()).toMatchObject({ connection: "error", connectionError: { kind: "host-exited" }, busy: false });
  expect(bridge.terminate).toHaveBeenCalledOnce();
  expect(store.getState().messages).toContainEqual(expect.objectContaining({ content: "Partial", incomplete: true }));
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
  await service.setModel("first-model");
  expect(bridge.call).toHaveBeenCalledWith("model", "session-1", "first-model", undefined);
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "model") throw new Error("Model unavailable");
    if (method === "open") return "session-1";
  });
  await service.setModel("example");
  settings.model = "example";
  expect(store.getState().messages).toContainEqual(expect.objectContaining({
    role: "notice", error: expect.objectContaining({ kind: "unknown" }),
  }));
  await service.send("Second");
  expect(bridge.call).toHaveBeenCalledWith("close", "session-1");
  expect(bridge.call).toHaveBeenCalledWith("open", expect.objectContaining({ model: "example" }), expect.any(Array), "session-1");
  await service.dispose();
});

it.each([
  { duringTurn: true, model: "example", expected: { model: "example" } },
  { duringTurn: false, model: "fusion:high", expected: { model: "auto", fusionTier: "high" } },
])("reopens an existing chat for $model (active turn: $duringTurn)", async ({ duringTurn, model, expected }) => {
  const { store, service, settings } = make();
  await service.connect();
  await service.send("First");
  const emit = (type: string, data?: object) => bridge.callbacks!.event("session-1", { type, data });
  if (!duringTurn) emit("session.idle");

  settings.model = model;
  await service.setModel(model);
  expect(store.getState()).toMatchObject({ model, busy: duringTurn });
  expect(bridge.call.mock.calls.map(([method]) => method)).toEqual(["connect", "open", "send"]);

  if (duringTurn) {
    emit("assistant.message_delta", { deltaContent: "First response" });
    expect(store.getState().messages.at(-1)?.content).toBe("First response");
    emit("session.idle");
  }

  bridge.call.mockImplementation(async (method) => method === "open" ? "new-session" : undefined);
  await expect(service.send("Second")).resolves.toBe(true);
  expect(bridge.call.mock.calls.slice(-3)).toEqual([
    ["close", "session-1"],
    ["open", expect.objectContaining(expected), expect.any(Array), "session-1"],
    ["send", "new-session", "Second"],
  ]);
  expect(store.getState().messages.filter(({ role }) => role === "user").map(({ content }) => content))
    .toEqual(["First", "Second"]);
  await service.dispose();
});

it("keeps reasoning separate from the answer while displaying intent and Fusion progress", async () => {
  const { store, service } = make();
  await service.connect();
  await service.send("Explain this");
  const emit = (type: string, data?: object) => bridge.callbacks!.event("session-1", { type, data });
  const assistant = () => store.getState().messages.at(-1);

  emit("assistant.intent", { intent: "Comparing notes" });
  expect(assistant()?.status).toBe("Comparing notes…");
  emit("assistant.fusion_phase_started", { phaseKind: "synthesis", model: "example" });
  expect(assistant()?.status).toBe("Fusion · synthesis · example");
  emit("session.auto_mode_resolved", { chosenModel: "example" });
  expect(assistant()?.model).toBe("example");
  emit("assistant.reasoning_delta", { deltaContent: "One" });
  emit("assistant.reasoning_delta", { deltaContent: " and two" });
  expect(assistant()).toMatchObject({ content: "", reasoning: "One and two", streaming: true });

  emit("assistant.message_delta", { deltaContent: "The answer" });
  emit("session.idle");
  expect(assistant()).toMatchObject({ content: "The answer", reasoning: "One and two", streaming: false });
  await service.dispose();
});

it("clears the stalled notice on activity and stops cleanly if the turn stalls again", async () => {
  vi.useFakeTimers();
  const { store, service, settings } = make();
  settings.connectTimeoutSeconds = 45;
  try {
    await service.connect();
    await service.send("Hello");
    await vi.advanceTimersByTimeAsync(134_999);
    expect(store.getState().stalled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().stalled).toMatchObject({ kind: "stalled", actions: expect.arrayContaining(["stop", "reconnect"]) });
    expect(store.getState().busy).toBe(true);
    bridge.callbacks!.event("session-1", { type: "assistant.message_delta", data: { deltaContent: "Partial" } });
    expect(store.getState().stalled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(135_000);
    expect(store.getState().stalled?.kind).toBe("stalled");
    await service.stop();
    expect(store.getState()).toMatchObject({ busy: false, stalled: undefined });
    await vi.advanceTimersByTimeAsync(135_000);
    expect(store.getState().stalled).toBeUndefined();
  } finally {
    await service.dispose();
    vi.useRealTimers();
  }
});

it("shows network retry progress and logs the terminal failure once, with no raw payload", async () => {
  const { store, service, log } = make();
  await service.connect();
  await service.send("First");
  const [method, sessionId] = bridge.call.mock.lastCall!;
  expect(method).toBe("send");
  const callbacks = bridge.callbacks!;
  callbacks.event(sessionId, { type: "session.info", data: { infoType: "model_retry" } });
  expect(store.getState().messages.at(-1)?.status).toContain("Retrying");
  callbacks.event(sessionId, { type: "assistant.message_delta", data: { deltaContent: "Partial" } });
  callbacks.event(sessionId, { type: "model.call_failure", data: { failureKind: "transport" } });
  callbacks.event(sessionId, { type: "session.error", data: { errorType: "query", errorCode: "foreign_credential", message: "Sensitive /note.md" } });
  callbacks.event(sessionId, { type: "assistant.message", data: { content: "Late answer" } });
  expect(store.getState().messages.at(-2)).toMatchObject({ content: "Partial", incomplete: true, streaming: false });
  expect(store.getState().messages.at(-1)?.error?.kind).toBe("network");
  const failures = log.mock.calls.filter(([, event]) => event === "error.turn");
  expect(failures).toEqual([["info", "error.turn", expect.objectContaining({ kind: "network", errorCode: "unrecognized" })]]);
  expect(JSON.stringify(failures)).not.toMatch(/Sensitive|credential|note\.md/);
  await service.dispose();
});

it("ignores an old send rejection after a newer turn starts", async () => {
  const { store, service } = make();
  await service.connect();
  let rejectOld: (error: Error) => void = () => {};
  const old = new Promise((_, reject) => { rejectOld = reject; });
  bridge.call.mockImplementation(async (method: string, ...args: unknown[]) => {
    if (method === "open") return "session-1";
    if (method === "send" && args[1] === "First") return old;
  });
  const first = service.send("First");
  await vi.waitFor(() => expect(bridge.call).toHaveBeenCalledWith("send", "session-1", "First"));
  await service.stop();
  await service.send("Next");
  rejectOld(new Error("Late reply"));
  await first;
  expect(store.getState()).toMatchObject({ connection: "ready", busy: true });
  expect(store.getState().messages.some(({ role }) => role === "error")).toBe(false);
  await service.dispose();
});

it("reports a slow connection and reconnects after its abandoned host is cleaned up", async () => {
  const { store, service, settings } = make();
  settings.connectTimeoutSeconds = 10;
  vi.useFakeTimers();
  try {
    bridge.call.mockImplementationOnce(() => new Promise(() => {}));
    const connecting = service.connect();
    await vi.advanceTimersByTimeAsync(10_000);
    await connecting;
    expect(store.getState().connectionError).toMatchObject({ kind: "timeout", message: expect.stringContaining("10s") });
    expect(bridge.terminate).toHaveBeenCalledOnce();
    await service.reconnect();
    expect(store.getState().connection).toBe("ready");
  } finally {
    await service.dispose();
    vi.useRealTimers();
  }
});

it("only reconnects once if an auto-reconnect cannot start the CLI", async () => {
  const { store, service } = make();
  await service.connect();
  bridge.callbacks!.disconnected();
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "connect") throw new Error("Not authenticated");
  });
  await expect(Promise.all([service.send("First"), service.send("Second")])).resolves.toEqual([false, false]);
  expect(bridge.call.mock.calls.filter(([method]) => method === "connect")).toHaveLength(2);
  expect(store.getState()).toMatchObject({ connection: "error", connectionError: { kind: "not-signed-in" }, busy: false });
  expect(bridge.call).not.toHaveBeenCalledWith("open", expect.anything());
  await service.dispose();
});

it("retries a mid-session model failure in a fresh session with the default model", async () => {
  const { store, service, settings, saveModel } = make();
  await service.connect();
  await service.send("First");
  bridge.callbacks!.event("session-1", { type: "session.idle", data: {} });
  settings.model = "gpt-does-not-exist";
  await service.setModel(settings.model);
  await service.send("Second");
  bridge.callbacks!.event("session-1", { type: "session.error", data: {
    errorType: "query", message: 'Execution failed: Model "gpt-does-not-exist" is not available.',
  } });
  expect(saveModel).toHaveBeenCalledOnce();
  expect(store.getState().model).toBe("");
  bridge.call.mockClear();
  await service.retry();
  expect(bridge.call).toHaveBeenCalledWith("close", "session-1");
  expect(bridge.call.mock.calls.filter(([method]) => method === "open")).toEqual([
    ["open", expect.not.objectContaining({ model: expect.anything() }), expect.any(Array)],
  ]);
  expect(bridge.call).toHaveBeenCalledWith("send", "session-1", "Second");
  await service.dispose();
});


it.each([
  ["cli", "missing", "cli-not-found", "cliPath"],
  ["cli", "relative", "cli-not-found", "cliPath"],
  ["cli", "not-file", "cli-not-executable", "cliPath"],
  ["cli", "not-executable", "cli-not-executable", "cliPath"],
  ["cli", "shim", "cli-unsupported-shim", "cliPath"],
  ["node", "missing", "node-not-found", "node"],
  ["node", "not-executable", "node-invalid", "node"],
] as const)("explains a %s path with %s before starting the host", async (runtime, problem, kind, docs) => {
  vi.mocked(runtime === "cli" ? resolveCliPath : resolveNodePath).mockReturnValueOnce({ problem });
  const { service, store } = make();
  await service.connect();
  expect(store.getState()).toMatchObject({ connection: "error", connectionError: { kind, docs } });
  expect(bridge.call).not.toHaveBeenCalled();
  await service.reconnect();
  expect(store.getState().connection).toBe("ready");
  expect(bridge.call.mock.calls.filter(([method]) => method === "connect")).toHaveLength(1);
  await service.dispose();
});

it("keeps a progressing turn and an unattended permission alive past 30 minutes", async () => {
  vi.useFakeTimers();
  const { store, service } = make();
  try {
    await service.connect();
    // A delayed acknowledgment must not end a turn that is already streaming or asking for permission.
    bridge.call.mockImplementation(async (method: string) => {
      if (method === "open") return "session-1";
      if (method === "send") return new Promise(() => {});
    });
    const sending = service.send("Long task");
    await vi.advanceTimersByTimeAsync(0);
    expect(bridge.call).toHaveBeenCalledWith("send", "session-1", "Long task");
    for (let index = 0; index < 34; index++) {
      await vi.advanceTimersByTimeAsync(60_000);
      bridge.callbacks!.event("session-1", { type: "assistant.message_delta", data: { deltaContent: "." } });
    }
    expect(store.getState().busy).toBe(true);
    expect(store.getState().stalled).toBeUndefined();

    const decision = bridge.callbacks!.permission({ kind: "write", fileName: "note.md" });
    const permission = store.getState().permission;
    expect(permission).toBeDefined();
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(store.getState()).toMatchObject({ busy: true, permission });
    expect(store.getState().stalled).toBeUndefined();
    service.resolvePermission(permission!.id, "once");
    await expect(decision).resolves.toMatchObject({ kind: "approved" });
    await vi.advanceTimersByTimeAsync(135_000);
    expect(store.getState().stalled?.kind).toBe("stalled");
    bridge.callbacks!.event("session-1", { type: "session.idle", data: {} });
    expect(store.getState()).toMatchObject({ busy: false, stalled: undefined });
    await expect(sending).resolves.toBe(true);
  } finally {
    await service.dispose();
    vi.useRealTimers();
  }
});

it("reports fresh context after a classified resume failure and retries without duplicate prompts", async () => {
  const { store, service } = make();
  await service.connect();
  await service.send("First");
  bridge.callbacks!.event("session-1", { type: "session.error", data: { message: "offline ECONNREFUSED" } });
  const oldRetry = store.getState().retryMessageId;
  bridge.call.mockImplementation(async (method: string, ...args: unknown[]) => {
    if (method === "open" && args[2]) throw new Error("resume offline ECONNREFUSED");
    if (method === "open") return "session-2";
  });

  await service.retry(oldRetry);
  expect(store.getState().messages.at(-1)?.error?.kind).toBe("network");
  expect(store.getState().retryMessageId).not.toBe(oldRetry);
  expect(store.getState().messages.some(({ content }) => content.includes("fresh context"))).toBe(false);
  await service.retry(oldRetry);
  expect(bridge.call).not.toHaveBeenCalledWith("send", "session-2", "First");
  await service.retry();
  expect(bridge.call).toHaveBeenCalledWith("send", "session-2", "First");
  expect(store.getState().messages.filter(({ role }) => role === "user")).toEqual([
    expect.objectContaining({ content: "First" }),
  ]);
  expect(store.getState().messages.filter(({ content }) => content.includes("A new conversation started"))).toHaveLength(1);
  await service.dispose();
});

it("resumes a stale session even when its close fails", async () => {
  const { service, log } = make();
  await service.connect();
  await service.send("First");
  bridge.callbacks!.event("session-1", { type: "session.idle" });
  service.markSessionStale();
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "close") throw new Error("Could not detach");
    if (method === "open") return "resumed";
  });
  await service.send("Second");
  expect(log).toHaveBeenCalledWith("warn", "session.close-failed", { code: undefined });
  expect(bridge.call).toHaveBeenCalledWith("open", expect.any(Object), expect.any(Array), "session-1");
  expect(bridge.call).toHaveBeenCalledWith("send", "resumed", "Second");
  await service.dispose();
});

it("reopens with the latest model when the selection changes during open", async () => {
  const { service, settings } = make();
  await service.connect();
  const initialOpen = Promise.withResolvers<string>();
  bridge.call.mockImplementation(async (method: string, ...args: unknown[]) => {
    if (method === "open") return args[2] ? "latest" : initialOpen.promise;
  });
  const turn = service.send("First");
  await vi.waitFor(() => expect(bridge.call).toHaveBeenCalledWith("open", expect.any(Object), expect.any(Array)));
  settings.model = "fusion:high";
  await service.setModel(settings.model);
  initialOpen.resolve("old");
  await turn;
  expect(bridge.call).toHaveBeenCalledWith("close", "old");
  expect(bridge.call).toHaveBeenCalledWith("open", expect.objectContaining({ model: "auto", fusionTier: "high" }), expect.any(Array), "old");
  expect(bridge.call).toHaveBeenCalledWith("send", "latest", "First");
  expect(bridge.call).not.toHaveBeenCalledWith("send", "old", expect.anything());

  bridge.callbacks!.event("latest", { type: "session.idle" });
  settings.model = "example";
  await service.setModel(settings.model);
  await service.send("Second");
  expect(bridge.call).not.toHaveBeenCalledWith("model", expect.anything(), expect.anything(), expect.anything());
  expect(bridge.call).toHaveBeenCalledWith("open", expect.objectContaining({ model: "example" }), expect.any(Array), "latest");
  await service.dispose();
});

it("uses injected environment, tools, clock, and timers for a turn", async () => {
  const env = { PATH: "", GCV_TEST: "injected" };
  const createTools = vi.fn<CopilotDependencies["createTools"]>(createVaultTools);
  const setTimeout = vi.fn<CopilotDependencies["setTimeout"]>().mockReturnValue(7);
  const clearTimeout = vi.fn<CopilotDependencies["clearTimeout"]>();
  const { app, service, store } = make({ env, createTools, now: () => 42, setTimeout, clearTimeout });
  try {
    await service.connect();
    expect(resolveCliPath).toHaveBeenCalledWith("", env);
    expect(resolveNodePath).toHaveBeenCalledWith("", env);
    expect(createBridge).toHaveBeenCalledWith("/usr/bin/node", expect.objectContaining({ GCV_TEST: "injected" }), expect.any(Object), expect.any(Logger));
    await service.send("hello");
    expect(createTools).toHaveBeenNthCalledWith(1, app);
    expect(createTools).toHaveBeenNthCalledWith(2, app);
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 135_000);
    const decision = bridge.callbacks!.permission({ kind: "write", fileName: "note.md" });
    const prompt = store.getState().permission!;
    expect(prompt.id).toMatch(/^perm-16-/);
    service.resolvePermission(prompt.id, "deny");
    await expect(decision).resolves.toEqual({ kind: "reject" });
    expect(clearTimeout).toHaveBeenCalledWith(7);
  } finally {
    await service.dispose();
  }
});

it.each(["send timeout", "abort failure", "close failure"])("recovers from a %s and accepts the next prompt", async (failureMode) => {
  const { service, store } = make();
  let connectionCount = 0;
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "connect") {
      connectionCount++;
      return { authenticated: true, catalog: { models: [] } };
    }
    if (method === "open") return `session-${connectionCount}`;
    if (connectionCount !== 1) return;
    if (method === "send" && failureMode === "send timeout") throw new TimeoutError("Sending", 10);
    if (method === "abort" && failureMode === "abort failure") throw new Error("Abort failed");
    if (method === "close" && failureMode === "close failure") throw new Error("Close failed");
  });
  try {
    await service.connect();
    await service.send("First");
    if (failureMode === "abort failure") await service.stop();
    if (failureMode === "close failure") await service.newChat();
    expect(store.getState()).toMatchObject({ connection: "ready", busy: false });
    expect(connectionCount).toBe(2);
    if (failureMode === "close failure") expect(store.getState().messages).toEqual([]);
    if (failureMode === "send timeout") {
      expect(store.getState().messages.at(-1)?.error?.kind).toBe("timeout");
    }

    await expect(service.send("Second")).resolves.toBe(true);
    bridge.callbacks!.event("session-2", { type: "assistant.message_delta", data: { deltaContent: "Recovered" } });
    bridge.callbacks!.event("session-2", { type: "session.idle" });
    expect(store.getState().messages.at(-1)).toMatchObject({ content: "Recovered", streaming: false });
  } finally {
    await service.dispose();
  }
});

it("clears a pending open without sending the cancelled prompt or resuming that session", async () => {
  const { service, store } = make();
  const opened = Promise.withResolvers<string>();
  const started = Promise.withResolvers<void>();
  bridge.call.mockImplementation(async (method: string) => {
    if (method === "connect") return { authenticated: true, catalog: { models: [] } };
    if (method === "open") {
      started.resolve();
      return opened.promise;
    }
  });
  try {
    await service.connect();
    const sending = service.send("Discard this");
    await started.promise;
    const clearing = service.newChat();
    expect(service.newChat()).toBe(clearing);
    await expect(service.send("Too early")).resolves.toBe(false);
    opened.resolve("cancelled");
    await Promise.all([sending, clearing]);
    expect(store.getState()).toMatchObject({ messages: [], busy: false });
    expect(bridge.call.mock.calls.map(([method]) => method)).toEqual(["connect", "open", "close"]);

    bridge.call.mockImplementation(async (method: string) => method === "open" ? "fresh" : undefined);
    await service.send("Keep this");
    expect(bridge.call.mock.calls.slice(-2)).toEqual([
      ["open", expect.any(Object), expect.any(Array)],
      ["send", "fresh", "Keep this"],
    ]);
    expect(store.getState().messages.filter(({ role }) => role === "user").map(({ content }) => content)).toEqual(["Keep this"]);
  } finally {
    opened.resolve("cancelled");
    await service.dispose();
  }
});
