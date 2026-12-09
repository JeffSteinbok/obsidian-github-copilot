// @vitest-environment node
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { build } from "esbuild";

const fakeSdk = `
exports.RuntimeConnection = { forSpawnedStdio: (options) => options };
exports.CopilotClient = class {
  constructor() { this.rpc = { models: { list: async () => ({ models: [{ id: "auto" }] }) } }; }
  async start() {}
  async stop() {}
  async forceStop() {}
  async getStatus() { return { version: "fixture" }; }
  async getAuthStatus() { return { isAuthenticated: true, login: "test" }; }
  async createSession(config) { return this.session(config); }
  async resumeSession(id, config) { return this.session(config, id); }
  session(config, id = "session-1") {
    const expected = config.tools.definitions.map(({ name }) => "custom:" + name);
    if (config.enableConfigDiscovery) expected.push("mcp:*");
    if (JSON.stringify(config.tools.availableTools) !== JSON.stringify(expected)) throw Error("Unexpected tool allowlist");
    return {
      sessionId: id,
      setModel: async (_model, options) => { if (options?.fusionTier === "max") throw Error("tier unavailable"); },
      disconnect: async () => {},
      abort: async () => {},
      sendAndWait: async () => {
        const approval = await config.permissions.onRequest({kind:"write", fileName:"note.md"});
        const result = await config.tools.definitions[0].handler({path:"note.md"});
        config.events.onEvent({type:"assistant.message",data:{content:approval.kind + ":" + result}});
      },
    };
  }
};
`;

interface Message {
  kind: string;
  id?: number;
  method?: string;
  args?: unknown[];
  sessionId?: string;
  event?: unknown;
  value?: unknown;
  error?: string;
}

class HostFixture {
  private nextId = 0;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  readonly events: Message[] = [];
  readonly callbacks: Message[] = [];
  readonly ready: Promise<void>;
  readonly exited: Promise<unknown[]>;

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    this.exited = once(child, "close");
    let ready: () => void = () => {};
    this.ready = new Promise((resolve) => { ready = resolve; });
    createInterface({ input: child.stdout }).on("line", (line) => {
      const message = JSON.parse(line) as Message;
      if (message.kind === "ready") ready();
      else if (message.kind === "event") this.events.push(message);
      else if (message.kind === "call") {
        this.callbacks.push(message);
        this.write({ kind: "reply", id: message.id, value: message.method === "permission" ? { kind: "approved" } : "note body" });
      } else if (message.kind === "reply" && message.id !== undefined) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending?.reject(new Error(message.error));
        else pending?.resolve(message.value);
      }
    });
  }

  private write(message: object): void {
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  call(method: string, ...args: unknown[]): Promise<unknown> {
    const id = this.nextId++;
    const result = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.write({ kind: "call", id, method, args });
    return result;
  }

  async close(): Promise<void> {
    this.child.stdin.end();
    await this.exited;
  }
}

let directory: string;
let host: HostFixture;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "gcv-host-test-"));
  const sdk = join(directory, "sdk.cjs");
  const script = join(directory, "host.cjs");
  await writeFile(sdk, fakeSdk);
  await build({
    entryPoints: [resolve("src/services/sdkHost.ts")],
    alias: { "@microsoft/copilot-sdk": sdk },
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: script,
    logLevel: "silent",
  });
  host = new HostFixture(spawn(process.execPath, [script], { stdio: "pipe" }));
  await host.ready;
});

afterEach(async () => {
  await host.close();
  await rm(directory, { recursive: true, force: true });
});

it("relays actual SDK-host session, permission, tool, and event messages", async () => {
  expect(await host.call("connect", { cliPath: "fixture" })).toMatchObject({ version: "fixture", authenticated: true });
  const session = await host.call("open", {}, [{ name: "vault_read_note", description: "Read note", parameters: {} }]);
  expect(session).toBe("session-1");
  await host.call("send", session, "hello", 1);
  await vi.waitFor(() => expect(host.events).toHaveLength(1));
  expect(host.callbacks).toEqual([
    expect.objectContaining({ method: "permission", args: [{ kind: "write", fileName: "note.md" }] }),
    expect.objectContaining({ method: "tool", args: ["vault_read_note", { path: "note.md" }] }),
  ]);
  expect(host.events).toContainEqual(expect.objectContaining({
    sessionId: "session-1", event: { type: "assistant.message", data: { content: "approved:note body" } },
  }));
  await host.call("model", session, "auto", "high");
  await host.call("abort", session);
  await host.call("close", session);
  await expect(host.call("send", session, "late")).rejects.toThrow(/no longer open/);
});

it("surfaces model configuration errors when opening a session", async () => {
  await host.call("connect", { cliPath: "fixture" });
  await expect(host.call("open", { model: "auto", fusionTier: "max" }, [])).rejects.toThrow(/tier unavailable/);
  expect(await host.call("open", { enableConfigDiscovery: true }, [{ name: "vault_read_note", parameters: {} }], "old-session")).toBe("old-session");
  await host.call("close", "old-session");
});
