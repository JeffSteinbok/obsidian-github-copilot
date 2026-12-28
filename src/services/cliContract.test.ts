// @vitest-environment node
import { createRequire } from "node:module";
import { connectorCases } from "../../test/fixtures/connectorCases";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { App, FileSystemAdapter, TFile } from "../__mocks__/obsidian";
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { build } from "esbuild";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { CopilotService, type CopilotDependencies } from "./CopilotService";
import { SdkBridge } from "./SdkBridge";
import { Logger } from "./logger";
import { HostFixture } from "../../test/fixtures/HostFixture";

const fixtureDir = resolve("test/fixtures");
const cliPath = join(fixtureDir, "fake-copilot-cli.js");
const transcriptDir = join(fixtureDir, "cli-transcripts");
const transcripts = (await readdir(transcriptDir)).filter((name) => name.endsWith(".jsonl"));
let directory: string;
let logPath: string;
const services: CopilotService[] = [];
let hostScript: string;

beforeAll(async () => {
  const host = await build({
    entryPoints: ["src/services/sdkHostEntry.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    banner: { js: 'globalThis.console = new (require("node:console").Console)(process.stderr);' },
    write: false,
  });
  hostScript = host.outputFiles[0].text;
});

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "gcv-contract-"));
  logPath = join(directory, "cli.log");
  vi.stubGlobal("GCV_SDK_HOST", hostScript);
  vi.stubGlobal("window", { setTimeout, clearTimeout });
  vi.stubEnv("FAKE_LOG", logPath);
});

async function entries() {
  const log = await readFile(logPath, "utf8").catch(() => "");
  return log.trimEnd().split("\n").filter(Boolean).map((entry) => {
    const [cli, host, ...event] = entry.split(" ");
    return { cli: Number(cli), host: Number(host), event: event.join(" ") };
  });
}

afterEach(async () => {
  try {
    await Promise.all(services.splice(0).map((service) => service.dispose()));
    const log = await entries();
    expect(log.filter(({ event }) => event.startsWith("unknown "))).toEqual([]);
    const pids = new Set(log.flatMap(({ cli, host }) => [cli, host]));
    pids.delete(process.pid); // Direct SDK tests spawn the CLI from this test runner.
    await vi.waitFor(() => {
      for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
    });
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  }
});

async function create(mode: string, patch: Partial<typeof DEFAULT_SETTINGS> = {}, deps: Partial<CopilotDependencies> = {}) {
  vi.stubEnv("FAKE_CLI_SCENARIO", mode);
  // Give the fixture a deliberately non-executable .js entry. The SDK must invoke standalone Node.
  const cli = join(directory, "copilot.js");
  await copyFile(cliPath, cli);
  await chmod(cli, 0o644);
  await symlink(resolve("node_modules"), join(directory, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  const settings = { ...DEFAULT_SETTINGS, nodePath: process.execPath, cliPath: cli, ...patch };
  const store = createChatStore({ model: settings.model });
  const app = new App();
  app.vault.adapter = new FileSystemAdapter(directory);
  const service = new CopilotService(app as unknown as import("obsidian").App, store, () => settings, new Logger(() => "off"), {
    saveDefaultModel: async () => { settings.model = ""; },
    ...deps,
  });
  services.push(service);
  return { app, store, service, settings };
}

async function recordedEvents() {
  return (await entries()).map(({ event }) => event);
}

it.each(["absolute", "relative", "missing"])("limits directory trust to resume with an absolute vault path (%s)", async (path) => {
  vi.stubEnv("FAKE_CLI_SCENARIO", "hang");
  const options = { workingDirectory: path === "absolute" ? directory : path === "relative" ? "vault" : undefined };
  const script = join(directory, "host.cjs");
  await writeFile(script, hostScript);
  const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const host = new HostFixture(child.stdin, child.stdout, once(child, "close"));
  try {
    await host.ready;
    await expect(host.call("connect", { cliPath })).resolves.toMatchObject({ version: "9.9.9-fake", authenticated: true });
    const session = await host.call("open", options, []);
    await host.call("model", session, "auto", "standard");
    await host.call("send", session, "Hello");
    await vi.waitFor(() => expect(host.events).toContainEqual(expect.objectContaining({
      sessionId: session, event: expect.objectContaining({ type: "assistant.message_delta" }),
    })));
    await host.call("abort", session);
    await host.call("close", session);
    await expect(host.call("open", options, [], session)).resolves.toBe(session);
    await host.call("close", session);
    await host.call("stop");
  } finally {
    await host.close();
  }
  const methods = await recordedEvents();
  expect(methods.find((entry) => entry.startsWith("args "))?.split(" ").slice(1)).toEqual(
    expect.arrayContaining(["--headless", "--no-auto-update", "--stdio"]),
  );
  expect(methods.filter((entry) => !/^(start |args |model )/.test(entry))).toEqual([
    "connect", "status.get", "auth.getStatus", "models.list", "mcp.config.list", "session.create", "session.model.switchTo",
    "session.send", "session.abort", "session.detach", "mcp.config.list", "session.resume",
    ...(path === "absolute" ? ["trust session"] : []), "session.detach", "runtime.shutdown",
  ]);
});

it.each([
  ["once", "approved"],
  ["deny", "reject"],
] as const)("streams a turn, reads a note, and returns the %s decision to the CLI", async (decision, result) => {
  const { app, service, settings, store } = await create("contract");
  const file = new TFile("fixture.md");
  await writeFile(join(directory, file.path), "Contract note");
  app.vault.getFileByPath.mockReturnValue(file);
  app.vault.cachedRead.mockImplementation((note) => readFile(join(directory, note.path), "utf8"));
  await service.connect();
  expect(store.getState().models).toContainEqual(expect.objectContaining({ value: "fusion:standard" }));
  settings.model = "fusion:standard";
  await service.setModel(settings.model);
  await service.send("Read the fixture note");
  await vi.waitFor(() => expect(store.getState().permission).toMatchObject({
    kind: "write", title: "Edit file fixture.md",
  }));
  expect(store.getState().messages.at(-1)).toMatchObject({ content: "Partial answer.", streaming: true });
  expect(app.vault.getFileByPath).toHaveBeenCalledWith(file.path);
  expect(app.vault.cachedRead).toHaveBeenCalledWith(file);
  const permission = store.getState().permission;
  if (!permission) throw new Error("Missing write approval prompt.");
  service.resolvePermission(permission.id, decision);
  await vi.waitFor(() => expect(store.getState().busy).toBe(false));
  expect(store.getState().messages.at(-1)).toMatchObject({ content: "Complete answer.", streaming: false });
  expect(await recordedEvents()).toEqual(expect.arrayContaining([
    "session.tools.handlePendingToolCall", "session.permissions.handlePendingPermissionRequest",
    expect.stringMatching(/^callback .*"requestId":"read-note".*"result":"Contract note"/),
    expect.stringContaining(`"kind":"${result}"`),
    expect.stringMatching(/^model .*"modelId":"auto".*"fusionTier":"standard"/),
  ]));
});

it("delivers a vault tool error to the CLI and finishes the turn", async () => {
  const { service, store } = await create("contract-tool-error");
  await service.connect();
  await service.send("Read a missing note");
  await vi.waitFor(() => expect(store.getState().busy).toBe(false));
  expect(await recordedEvents()).toContainEqual(expect.stringMatching(/^callback .*"requestId":"read-note".*"error":/));
  expect(store.getState().messages.at(-1)?.toolCalls[0]).toMatchObject({
    status: "failed", error: { kind: "tool-failed" },
  });
});

it("times out when the CLI never answers connect", async () => {
  let expire: (() => void) | undefined;
  const { service, store } = await create("slowconnect", { connectTimeoutSeconds: 10 }, {
    setTimeout: (callback, delay) => {
      if (delay === 10_000) expire = callback;
      return Number(setTimeout(callback, delay));
    },
    clearTimeout,
  });
  const connecting = service.connect();
  await vi.waitFor(async () => expect(await recordedEvents()).toContain("connect"), { timeout: 4000 });
  expect(expire).toBeTypeOf("function");
  expire?.();
  await connecting;
  expect(store.getState()).toMatchObject({ connection: "error", connectionError: { kind: "timeout" } });
});

it.each(transcripts)("replays signed-out CLI transcript %s through the real host", async (file) => {
  vi.stubEnv("FAKE_CLI_SCENARIO", "replay");
  vi.stubEnv("FAKE_CLI_TRANSCRIPT", join(transcriptDir, file));
  const bridge = new SdkBridge(process.execPath, process.env, {
    failed: vi.fn(), permission: vi.fn(), tool: vi.fn(), event: vi.fn(),
  }, new Logger(() => "off"));
  try {
    await expect(bridge.call("connect", { cliPath })).resolves.toEqual({
      version: file.replace(/\.jsonl$/, ""), authenticated: false, catalog: { models: [] },
    });
    await bridge.call("stop");
  } finally {
    await bridge.terminate();
  }
  expect(await recordedEvents()).toEqual(expect.arrayContaining(["connect", "status.get", "auth.getStatus", "runtime.shutdown"]));
  expect(await recordedEvents()).not.toContain("models.list");
});

it.each([
  ["proto3", "cli-protocol-mismatch", "uses protocol 3"],
  ["proto5", "cli-protocol-mismatch", "Update the plugin"],
  ["proto-none", "cli-protocol-mismatch", "didn't report a protocol version"],
  ["noauth", "not-signed-in", "/login"],
  ["catalog-offline", "network", "proxy"],
  ["exit-at-start", "cli-start-failed", "module-not-found"],
] as const)("classifies %s and can reconnect without creating a duplicate session", async (mode, kind, hint) => {
  const { service, store } = await create(mode);
  await service.connect();
  expect(store.getState().connectionError).toMatchObject({ kind, message: expect.stringContaining(hint) });
  if (mode.startsWith("proto")) expect(store.getState().connectionError?.message).toContain("9.9.9-fake");
  vi.stubEnv("FAKE_CLI_SCENARIO", "ok");
  await service.reconnect();
  expect(store.getState().connection).toBe("ready");
  await service.send("Hello");
  await vi.waitFor(() => expect(store.getState().busy).toBe(false));
  expect((await entries()).filter(({ event }) => event === "session.create")).toHaveLength(1);
  expect((await entries()).some(({ event }) => event === "session.sendAndWait")).toBe(false);
});

it.each([
  ["crash", "cli-exited"],
  ["auth", "not-signed-in"],
  ["authz", "no-access"],
  ["quota", "quota-exhausted"],
  ["credits", "quota-exhausted"],
  ["rate", "rate-limited"],
  ["policy", "policy-blocked"],
  ["model", "model-unavailable"],
  ["network", "network"],
  ["unknown", "unknown"],
] as const)("ends %s, marks the response incomplete, and recovers", async (mode, kind) => {
  const { service, store } = await create(mode);
  await service.connect();
  await service.send("Hello");
  await vi.waitFor(() => expect(store.getState().busy).toBe(false), { timeout: 3000 });
  expect(store.getState().messages).toContainEqual(expect.objectContaining({ content: "Partial answer.", incomplete: true }));
  expect(store.getState().messages.filter((message) => message.role === "error"))
    .toEqual([expect.objectContaining({ error: expect.objectContaining({ kind, actions: expect.arrayContaining(["open-docs"]) }) })]);
  vi.stubEnv("FAKE_CLI_SCENARIO", "ok");
  await service.reconnect();
  await service.send("Next");
  await vi.waitFor(() => expect(store.getState().busy).toBe(false));
  expect(store.getState().messages.findLast(({ role }) => role === "assistant")?.content).toBe("Complete answer.");
  if (mode === "model") {
    expect(store.getState().messages.some(({ content }) => content.includes("A new conversation started"))).toBe(true);
  }
  expect((await entries()).filter(({ event }) => event === "session.create")).toHaveLength(2);
});

it("detects a CLI exit while idle, then reconnects once on the next send", async () => {
  const { service, store } = await create("crash-idle");
  await service.connect();
  await service.send("First");
  await vi.waitFor(() => expect(store.getState().connectionError?.kind).toBe("cli-exited"), { timeout: 3500 });
  expect(store.getState().messages.at(-1)).toMatchObject({ content: "Complete answer.", streaming: false });
  vi.stubEnv("FAKE_CLI_SCENARIO", "ok");
  await service.send("Next");
  await vi.waitFor(() => expect(store.getState().busy).toBe(false));
  expect(store.getState().connection).toBe("ready");
  expect((await entries()).filter(({ event }) => event === "connect")).toHaveLength(2);
  expect((await entries()).filter(({ event }) => event === "session.create")).toHaveLength(2);
});

it.each(["sub-agent", "tool-error"])("preserves the root turn when %s fails", async (mode) => {
  const { service, store } = await create(mode);
  await service.connect();
  await service.send("Hello");
  await vi.waitFor(() => expect(store.getState().busy).toBe(false));
  const assistant = store.getState().messages.find((message) => message.role === "assistant");
  expect(assistant?.content).toBe("Complete answer.");
  expect(assistant?.incomplete).toBeUndefined();
  if (mode === "tool-error") expect(assistant?.toolCalls[0]).toMatchObject({ status: "failed", error: { kind: "tool-failed" } });
  if (mode === "sub-agent") expect(store.getState().messages).toContainEqual(expect.objectContaining({ role: "notice", error: expect.objectContaining({ kind: "unknown" }) }));
});

it("clears a stale saved model and retries using the default", async () => {
  const { service, settings, store } = await create("ok", { model: "gpt-does-not-exist" });
  await service.connect();
  await service.send("Hello");
  expect(store.getState().messages.at(-1)?.error?.kind).toBe("model-unavailable");
  expect(settings.model).toBe("");
  expect(store.getState().model).toBe("");
  await service.retry();
  await vi.waitFor(() => expect(store.getState().messages.at(-1)?.content).toBe("Complete answer."));
});

it("preserves the structured RPC rejection with sensitive fields removed", async () => {
  const { settings } = await create("send-reject");
  const bridge = new SdkBridge(process.execPath, process.env, {
    failed: vi.fn(), permission: vi.fn(), tool: vi.fn(), event: vi.fn(),
  }, new Logger(() => "off"));
  try {
    await bridge.call("connect", { cliPath: settings.cliPath });
    const session = await bridge.call("open", {}, []);
    const result = await bridge.call("send", session, "Hello").catch((error: unknown) => error);
    expect(result).toMatchObject({
      info: { phase: "send", rpcCode: -32603, data: { errorCode: "no_account", remediation: "sign_in", statusCode: 401 } },
    });
    expect(JSON.stringify(result)).not.toMatch(/private|stack|providerCallId|message/);
  } finally {
    await bridge.terminate();
  }
});

it.skipIf(process.platform === "win32")("runs an npm-style shebang under the configured Node instead of the earlier PATH node", async () => {
  const { settings, service, store } = await create("ok");
  const node = join(directory, "node");
  const fakePathNode = join(directory, "bad");
  await writeFile(node, `#!/bin/sh\nexport FAKE_CONFIGURED_NODE=selected\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
  await mkdir(fakePathNode);
  await writeFile(join(fakePathNode, "node"), "#!/bin/sh\nexit 41\n", { mode: 0o755 });
  const cli = join(directory, "copilot");
  await copyFile(settings.cliPath, cli);
  await chmod(cli, 0o755);
  vi.stubEnv("PATH", fakePathNode);
  settings.cliPath = cli;
  settings.nodePath = node;
  await service.connect();
  expect(store.getState().connection).toBe("ready");
  expect((await entries())[0]?.event).toBe("start ok selected");
});

it("classifies an unsupported Node version before starting any CLI", async () => {
  const { service, store } = await create("ok");
  vi.stubGlobal("GCV_SDK_HOST", `Object.defineProperty(process.versions, "node", { value: "18.20.4" });\n${hostScript}`);
  await service.connect();
  expect(store.getState()).toMatchObject({
    connection: "error", nodeVersion: "18.20.4", connectionError: { kind: "node-unsupported" },
  });
  expect(await entries()).toHaveLength(0);
  vi.stubGlobal("GCV_SDK_HOST", hostScript);
  await service.reconnect();
  expect(store.getState().connection).toBe("ready");
});

it.skipIf(process.platform === "win32")("classifies a wrong Node executable without trying RPC stop", async () => {
  const { service, store, settings } = await create("ok", { nodePath: "/bin/echo" });
  await service.connect();
  expect(store.getState().connectionError?.kind).toBe("node-invalid");
  expect(await entries()).toHaveLength(0);
  settings.nodePath = process.execPath;
  await service.reconnect();
  expect(store.getState().connection).toBe("ready");
});

it.skipIf(process.platform === "win32")("ends a partial turn if the standalone host is killed and reaps the CLI", async () => {
  const { service, store } = await create("hang");
  await service.connect();
  await service.send("Hello");
  await vi.waitFor(() => expect(store.getState().messages.at(-1)?.content).toBe("Partial answer."));
  const [first] = await entries();
  expect(first.event).toContain("start hang");
  process.kill(first.host, "SIGKILL");
  await vi.waitFor(() => expect(store.getState()).toMatchObject({
    busy: false, connection: "error", connectionError: { kind: "host-exited" },
  }));
  expect(store.getState().messages.at(-2)).toMatchObject({ content: "Partial answer.", incomplete: true });
});

it.each(connectorCases)("initializes and diagnoses $mode through the real SDK", async ({ mode, warning, diagnostics }) => {
  vi.stubEnv("HOME", directory);
  vi.stubEnv("COPILOT_HOME", join(directory, "copilot"));
  const { service, store } = await create(mode, { managedConnectors: true, loadUserConfig: true });
  await service.connect();
  if (mode === "connector-enabled") {
    const snapshot = await service.connectorDiagnostics();
    expect(snapshot).toMatchObject({
      session: "no active chat", mcpStatus: "user-config", mcpServerStates: { unobserved: 1 },
      mcpServers: [{ name: "example-mcp", state: "unobserved", source: "user" }],
    });
    expect(snapshot).not.toHaveProperty("cloudServers");
    expect(JSON.stringify(snapshot)).not.toContain("private-command");
    const beforeChat = await recordedEvents();
    expect(beforeChat).toContain("mcp.config.list");
    expect(beforeChat).not.toContain("session.create");
    expect(beforeChat).not.toContain("session.send");
  }
  await service.send("Hello");
  await vi.waitFor(() => expect(store.getState().busy).toBe(false));
  const notices = store.getState().messages.filter(({ role }) => role === "notice").map(({ content }) => content);
  expect(notices).toEqual(warning ? [expect.stringMatching(warning)] : []);
  expect(await service.connectorDiagnostics()).toEqual(diagnostics);

  const calls = (await recordedEvents()).filter((method) => method.startsWith("session.connectors."));
  if (mode === "connector-policy") {
    expect(calls).toEqual(["session.connectors.getCapabilities", "session.connectors.getStatus"]);
    expect(await recordedEvents()).not.toContain("session.mcp.list");
    return;
  }
  const startup = ["getCapabilities"];
  if (diagnostics.session === "enabled") startup.push("getAccount");
  if (diagnostics.catalog === "checked") startup.push("list");
  if (diagnostics.sessionAccount === "selected") startup.push("reconcile");
  expect(calls).toEqual([...startup, "getCapabilities", "getStatus"].map((name) => "session.connectors." + name));
});

// The metadata snapshot exposes the same policy without starting configured servers.
it("returns the organization's third-party MCP block through the SDK", async () => {
  vi.stubEnv("FAKE_CLI_SCENARIO", "connector-policy");
  const { CopilotClient, RuntimeConnection } = createRequire(import.meta.url)("@microsoft/copilot-sdk") as typeof import("@microsoft/copilot-sdk");
  const client = new CopilotClient({
    mode: "coding-agent",
    runtime: RuntimeConnection.forSpawnedStdio({
      path: process.execPath, args: [cliPath],
      env: { ...process.env, HOME: directory, COPILOT_HOME: join(directory, "copilot") },
    }),
  });
  try {
    await client.start();
    const session = await client.createSession({ permissions: { onRequest: () => ({ kind: "reject" }) } });
    expect(await session.rpc.metadata.snapshot()).toMatchObject({ mcp3pEnabled: false });
    expect(await session.rpc.mcp.list()).toMatchObject({ host: { mcp3pEnabled: false } });
    await session.disconnect();
  } finally {
    await client.stop();
  }
});
