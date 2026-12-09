// @vitest-environment node
import { App, FileSystemAdapter } from "../__mocks__/obsidian";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { build } from "esbuild";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { CopilotService } from "./CopilotService";
import { SdkBridge } from "./SdkBridge";
import { Logger } from "./logger";

const cliPath = resolve("test/fixtures/fake-copilot.cjs");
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
    const pids = new Set((await entries()).flatMap(({ cli, host }) => [cli, host]));
    await vi.waitFor(() => {
      for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
    });
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await rm(directory, { recursive: true, force: true });
  }
});

async function create(mode: string, patch: Partial<typeof DEFAULT_SETTINGS> = {}) {
  vi.stubEnv("FAKE_MODE", mode);
  // Give the fixture a deliberately non-executable .js entry. The SDK must invoke standalone Node.
  const cli = join(directory, "copilot.js");
  await copyFile(cliPath, cli);
  await chmod(cli, 0o644);
  await symlink(resolve("node_modules"), join(directory, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  const settings = { ...DEFAULT_SETTINGS, nodePath: process.execPath, cliPath: cli, ...patch };
  const store = createChatStore({ model: settings.model });
  const app = new App();
  app.vault.adapter = new FileSystemAdapter(directory);
  const service = new CopilotService(app as unknown as import("obsidian").App, store, () => settings, new Logger(() => "off"), { saveDefaultModel: async () => { settings.model = ""; } });
  services.push(service);
  return { store, service, settings };
}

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
  vi.stubEnv("FAKE_MODE", "ok");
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
  vi.stubEnv("FAKE_MODE", "ok");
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
  vi.stubEnv("FAKE_MODE", "ok");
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
