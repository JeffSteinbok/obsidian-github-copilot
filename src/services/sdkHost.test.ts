// @vitest-environment node
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { PassThrough, type Readable, type Writable } from "node:stream";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { build } from "esbuild";
import { startHost } from "./sdkHost";

const fakeSdk = `
exports.RuntimeConnection = { forSpawnedStdio: (options) => options };
exports.CopilotClient = class {
  constructor({ runtime }) {
    this.authenticated = runtime.path !== "signed-out";
    this.rpc = { models: { list: async () => {
      if (!this.authenticated) throw Error("Cannot fetch models while signed out");
      return { models: [{ id: "auto" }] };
    } } };
  }
  async start() {}
  async stop() {}
  async forceStop() {}
  async getStatus() { return { version: "fixture" }; }
  async getAuthStatus() { return { isAuthenticated: this.authenticated, login: this.authenticated ? "test" : undefined }; }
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
      send: async ({ prompt }) => {
        if (prompt === "disconnect") throw Error("Connection is closed");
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
  info?: unknown;
}

class HostFixture {
  private nextId = 0;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  rejectPermission = false;
  readonly events: Message[] = [];
  readonly callbacks: Message[] = [];
  readonly disconnections: Message[] = [];
  readonly ready: Promise<void>;
  constructor(private readonly input: Writable, output: Readable, readonly exited: Promise<unknown>) {
    let ready: () => void = () => {};
    this.ready = new Promise((resolve) => { ready = resolve; });
    createInterface({ input: output }).on("line", (line) => {
      const message = JSON.parse(line) as Message;
      if (message.kind === "ready") ready();
      else if (message.kind === "event") this.events.push(message);
      else if (message.kind === "disconnected") this.disconnections.push(message);
      else if (message.kind === "call") {
        this.callbacks.push(message);
        if (message.method === "permission" && this.rejectPermission) {
          this.write({ kind: "reply", id: message.id, error: "Permission callback failed" });
        } else {
          this.write({ kind: "reply", id: message.id, value: message.method === "permission" ? { kind: "approved" } : "note body" });
        }
      } else if (message.kind === "reply" && message.id !== undefined) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending?.reject(Object.assign(new Error(message.error), { info: message.info }));
        else pending?.resolve(message.value);
      }
    });
  }

  write(message: object): void {
    this.input.write(`${JSON.stringify(message)}\n`);
  }

  call(method: string, ...args: unknown[]): Promise<unknown> {
    const id = this.nextId++;
    const result = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.write({ kind: "call", id, method, args });
    return result;
  }

  async close(): Promise<void> {
    this.input.end();
    await this.exited;
  }
}

describe.each(["bundled child", "in process"])("SDK host %s", (transport) => {
  let directory: string;
  let host: HostFixture;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "gcv-host-test-"));
    const sdk = join(directory, "sdk.cjs");
    await writeFile(sdk, fakeSdk);
    if (transport === "bundled child") {
      const script = join(directory, "host.cjs");
      await build({
        entryPoints: [resolve("src/services/sdkHostEntry.ts")],
        alias: { "@microsoft/copilot-sdk": sdk },
        bundle: true,
        platform: "node",
        format: "cjs",
        outfile: script,
        logLevel: "silent",
      });
      const child = spawn(process.execPath, [script], { stdio: "pipe" });
      host = new HostFixture(child.stdin, child.stdout, once(child, "close").then(([code]: unknown[]) => code));
    } else {
      const input = new PassThrough();
      const output = new PassThrough();
      const exited = Promise.withResolvers<number>();
      const Client = () => Promise.resolve(createRequire(import.meta.url)(sdk) as Awaited<ReturnType<Parameters<typeof startHost>[0]["Client"]>>);
      host = new HostFixture(input, output, exited.promise);
      startHost({ input, output, Client, exit: (code) => { output.end(); exited.resolve(code); } });
    }
    await host.ready;
  });

  afterEach(async () => {
    await host.close();
    await rm(directory, { recursive: true, force: true });
  });

  it("connects a signed-out CLI without loading models, then refuses new sessions after stop", async () => {
    await expect(host.call("connect", { cliPath: "signed-out" })).resolves.toMatchObject({
      authenticated: false, catalog: { models: [] },
    });
    await expect(host.call("connect", { cliPath: "fixture" })).rejects.toThrow(/already connected/);
    await host.call("stop");
    await host.call("stop");
    await expect(host.call("open", {}, [])).rejects.toThrow(/not connected/);
  });

  it("relays actual SDK-host session, permission, tool, and event messages", async () => {
    expect(await host.call("connect", { cliPath: "fixture" })).toMatchObject({ version: "fixture", authenticated: true });
    const session = await host.call("open", {}, [{ name: "vault_read_note", description: "Read note", parameters: {} }]);
    expect(session).toBe("session-1");
    await host.call("send", session, "hello");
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

  it("serializes transport failure with the request phase and notifies the renderer once", async () => {
    await host.call("connect", { cliPath: "fixture" });
    const session = await host.call("open", {}, []);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(host.call("send", session, "disconnect")).rejects.toMatchObject({
        info: { phase: "send", connection: "closed" },
      });
    }
    expect(host.disconnections).toHaveLength(1);
  });

  it("surfaces a rejected permission callback without executing the tool", async () => {
    await host.call("connect", { cliPath: "fixture" });
    const session = await host.call("open", {}, [{ name: "vault_read_note", parameters: {} }]);
    host.rejectPermission = true;
    await expect(host.call("send", session, "First")).rejects.toMatchObject({
      message: "Permission callback failed", info: { phase: "send" },
    });
    expect(host.callbacks.map(({ method }) => method)).toEqual(["permission"]);
    expect(host.events).toEqual([]);
    expect(host.disconnections).toEqual([]);

    host.rejectPermission = false;
    await host.call("send", session, "Second");
    expect(host.callbacks.map(({ method }) => method)).toEqual(["permission", "permission", "tool"]);
    expect(host.events).toContainEqual(expect.objectContaining({
      event: { type: "assistant.message", data: { content: "approved:note body" } },
    }));
  });

  it("stops after an invalid renderer message and exits with a failure code", async () => {
    await host.call("connect", { cliPath: "fixture" });
    host.write({ kind: "ready" });
    await expect(host.exited).resolves.toBe(1);
  });
});
