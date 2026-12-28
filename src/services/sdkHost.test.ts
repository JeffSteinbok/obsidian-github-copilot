// @vitest-environment node
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { startHost } from "./sdkHost";
import { connectorCases } from "../../test/fixtures/connectorCases";
import { HostFixture } from "../../test/fixtures/HostFixture";

const fakeSdk = `
exports.RuntimeConnection = { forSpawnedStdio: (options) => options };
exports.CopilotClient = class {
  constructor({ runtime }) {
    this.availability = { "connector-disabled": "disabled", "connector-unavailable": "unavailable" }[runtime.path] ?? "enabled";
    this.authenticated = runtime.path !== "signed-out";
    this.fixture = runtime.path;
    if (runtime.path.startsWith("connector-") && !runtime.env.COPILOT_CLI_ENABLED_FEATURE_FLAGS?.split(",").includes("MANAGED_MCP_SERVERS")) throw Error("missing host feature flag");
    this.rpc = { models: { list: async () => {
      if (!this.authenticated) throw Error("Cannot fetch models while signed out");
      return { models: [{ id: "auto" }] };
    } }, mcp: { config: { list: async () => {
      if (this.fixture === "mcp-config-error") throw Error("sensitive config error");
      return { servers: { "private-server": { type: "local", command: "sensitive command", args: ["sensitive arg"] } } };
    } } }, connectors: {
      getAccounts: async () => {
        if (this.fixture === "discovery-error") throw Error("sensitive raw error");
        if (this.availability !== "enabled" || this.fixture === "connector-no-account") return { availability: this.availability, accounts: [] };
        const account = { accountId: "private-id", authInfo: { login: "test", host: "github.com", type: "user" } };
        return { availability: "enabled", accounts: this.fixture === "ambiguous" ? [account, account] : [account] };
      },
      list: async ({ accountId }) => {
        if (accountId !== "private-id") throw Error("wrong account");
        if (this.fixture === "connector-empty") return { connectors: [{ status: "not_connected" }] };
        if (this.fixture === "catalog-error") throw Error("sensitive raw error");
        return { connectors: [{ status: "connected", name: "private-name" }, { status: "not_connected" }] };
      },
    } };
  }
  async start() {}
  async stop() {}
  async forceStop() {}
  async getStatus() { return { version: "fixture" }; }
  async getAuthStatus() { return { isAuthenticated: this.authenticated, login: this.authenticated ? "test" : undefined, host: "github.com", authType: "user" }; }
  async createSession(config) { return this.session(config); }
  async resumeSession(id, config) { return this.session(config, id); }
  session(config, id = "session-1") {
    const expected = config.tools.definitions.map(({ name }) => "custom:" + name);
    if (config.enableConfigDiscovery) expected.push("mcp:*");
    if (JSON.stringify(config.tools.availableTools) !== JSON.stringify(expected)) throw Error("Unexpected tool allowlist");
    if (!config.enableConfigDiscovery && JSON.stringify(config.mcp?.disabledServers) !== JSON.stringify(["private-server"])) throw Error("user MCP servers not disabled");
    if (config.enableConfigDiscovery && JSON.stringify(config.mcp?.disabledServers) !== "[]") throw Error("enabled user MCP servers were disabled");
    if (this.fixture.startsWith("connector-") && config.enableConfigDiscovery && config.experiments?.flags?.MANAGED_MCP_SERVERS !== true) throw Error("missing session feature flag");
    if (config.mcp.oauthTokenStorage !== "in-memory" || config.mcp.onAuthRequest) throw Error("Unexpected auth policy");
    let stage = 0;
    const mcp3pEnabled = this.fixture !== "connector-policy";
    const runtimeServers = this.fixture === "connector-no-projection" ? [] : [
      { connectorName: "fake-service", runtimeServerId: "private-runtime-id",
        status: !mcp3pEnabled ? "stopped" : this.fixture === "connector-server-failed" ? "failed" : "connected" },
    ];
    return {
      sessionId: id,
      rpc: { metadata: { snapshot: async () => {
        if (this.fixture === "no-policy") throw Error("private metadata");
        return { mcp3pEnabled };
      } }, mcp: { oauth: { login: async ({ serverName }) => {
        if (serverName !== "private-server") throw Error("unexpected");
        if (this.fixture === "invalid-login") return { authorizationUrl: "file:///private" };
        if (this.fixture === "login-error") throw Error("private details");
        return {};
      } }, listConfigured: async () => {
        if (this.fixture === "connector-enabled") return { servers: [
          { name: "example-mcp", enabled: true, source: "user", live: { status: "connected" } },
        ] };
        if (this.fixture.startsWith("connector-")) return { servers: [] };
        if (this.fixture === "mcp-status-error") throw Error("private diagnostic error");
        return { servers: [
          { name: "private-server", source: "user", enabled: true, live: { status: "needs-auth", error: "private details" },
            url: "https://example.invalid", headers: { Authorization: "secret" }, command: "private-command",
            args: ["private-arg"], env: { PRIVATE: "private-value" } },
          { name: "other-private-server", enabled: false, live: { status: "connected" } },
          { name: "third-private-server", enabled: true },
          { name: "pending", enabled: true, live: { status: "pending" } },
          { name: "unknown", source: "private", enabled: true, live: { status: "private" } },
        ] };
      } }, connectors: {
        getCapabilities: async () => {
          if (this.fixture === "capability-error") throw Error("sensitive raw error");
          if (this.fixture.startsWith("connector-")) {
            if (stage === 0) stage = 1;
            return { availability: this.availability };
          }
          return { availability: "disabled" };
        },
        getAccount: async () => {
          if (stage !== 1) throw Error("unexpected account call");
          stage = 2;
          return this.fixture === "connector-no-account" ? null : { accountId: "private-id" };
        },
        list: async ({ accountId }) => {
          if (stage !== 2 || accountId !== "private-id") throw Error("unexpected catalog call");
          stage = 3;
          if (this.fixture === "connector-list-error") throw Object.assign(Error("sensitive raw error"), { code: -32603 });
          return { connectors: this.fixture === "connector-empty" ? [] : [{ status: "connected" }] };
        },
        reconcile: async ({ accountId }) => {
          if (stage !== 3 || accountId !== "private-id") throw Error("unexpected reconcile call");
          stage = 4;
          return { availability: "enabled", runtimeServers };
        },
        getStatus: async () => {
          if (this.fixture === "status-error") throw Error("sensitive raw error");
          if (this.fixture.startsWith("connector-") && stage >= 4) {
            return { accountId: "private-id", runtimeServers };
          }
          return { runtimeServers: [] };
        },
      } },
      setModel: async (_model, options) => { if (options?.fusionTier === "max") throw Error("tier unavailable"); },
      disconnect: async () => {},
      abort: async () => {},
      send: async ({ prompt, mode }) => {
        if (prompt === "disconnect") throw Error("Connection is closed");
        if (prompt === "steer-mode" && mode !== "immediate") throw Error("missing immediate mode");
        const approval = await config.permissions.onRequest({kind:"write", fileName:"note.md"});
        const result = await config.tools.definitions[0].handler({path:"note.md"});
        config.events.onEvent({type:"assistant.message",data:{content:approval.kind + ":" + result}});
      },
    };
  }
};
`;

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
    await host.call("send", session, "steer-mode", "immediate");
    await vi.waitFor(() => expect(host.events).toHaveLength(2));
    expect(host.callbacks.slice(0, 2)).toEqual([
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

  it("runs an ACP turn through the host without accessing real credentials", async () => {
    const script = join(directory, "agent.js");
    await writeFile(script, `
      const readline = require("node:readline");
      const send = (m) => process.stdout.write(JSON.stringify({jsonrpc:"2.0", ...m}) + "\\n");
      readline.createInterface({input:process.stdin}).on("line", (line) => {
        const m = JSON.parse(line);
        if (m.method === "initialize") send({id:m.id,result:{protocolVersion:1,agentCapabilities:{}}});
        else if (m.method === "session/new") {
          if (!m.params.mcpServers.some((s) => s.name === "obsidian_vault")) throw Error("missing vault server");
          send({id:m.id,result:{sessionId:"acp-test"}});
        } else if (m.method === "session/prompt") {
          send({method:"session/update",params:{sessionId:"acp-test",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"hello"}}}});
          send({id:m.id,result:{stopReason:"end_turn"}});
        }
      });
    `);
    await host.call("connect", { cliPath: script });
    const session = await host.call("open", { workingDirectory: directory, agentMode: true }, []);
    expect(session).toBe("acp-test");
    const diagnostics = await host.call("connectorDiagnostics", session);
    expect(diagnostics).toMatchObject({ session: "unavailable", sessionStatus: "not-checked", mcpStatus: "not-checked" });
    expect(diagnostics).not.toHaveProperty("mcpServers");
    expect(diagnostics).not.toHaveProperty("cloudServers");
    await host.call("send", session, "hello");
    expect(host.events).toContainEqual(expect.objectContaining({
      sessionId: "acp-test", event: expect.objectContaining({ type: "assistant.message_delta" }),
    }));
    expect(host.events).toContainEqual(expect.objectContaining({
      sessionId: "acp-test", event: expect.objectContaining({ type: "session.idle" }),
    }));
    await host.call("close", session);
  });

  it("surfaces model configuration errors when opening a session", async () => {
    await host.call("connect", { cliPath: "fixture" });
    await expect(host.call("open", { model: "auto", fusionTier: "max" }, [])).rejects.toThrow(/tier unavailable/);
    expect(await host.call("open", { enableConfigDiscovery: true }, [{ name: "vault_read_note", parameters: {} }], "old-session")).toBe("old-session");
    await host.call("close", "old-session");
  });

  it("reports only display fields from user configuration without a chat and effective configuration with one", async () => {
    await host.call("connect", { cliPath: "fixture" });
    expect(await host.call("connectorDiagnostics")).toEqual({
      authType: "user", discovery: "enabled", accountCount: 1, matchingAccounts: 1,
      catalog: "checked", connectedCount: 1, session: "no active chat", sessionStatus: "not-checked", mcpStatus: "user-config",
      mcpServers: [{ name: "private-server", state: "unobserved", source: "user" }], mcpServerStates: { unobserved: 1 },
    });
    const session = await host.call("open", {}, []);
    expect(await host.call("connectorDiagnostics", session)).toEqual({
      authType: "user", discovery: "enabled", accountCount: 1, matchingAccounts: 1,
      catalog: "checked", connectedCount: 1, session: "disabled", sessionStatus: "checked",
      sessionMcpToolsAllowed: false, sessionAccount: "not selected", runtimeServers: 0, cloudServers: [],
      mcpStatus: "checked", mcpServerStates: { "needs-auth": 1, disabled: 1, pending: 1, unobserved: 2 },
      mcpServers: [
        { name: "private-server", state: "needs-auth", source: "user" },
        { name: "other-private-server", state: "disabled" },
        { name: "third-private-server", state: "unobserved" },
        { name: "pending", state: "pending" },
        { name: "unknown", state: "unobserved" },
      ],
    });
  });

  it("requires active discovery and a fresh observation before interactive login", async () => {
    await host.call("connect", { cliPath: "fixture" });
    const off = await host.call("open", {}, []);
    await expect(host.call("mcpSignInServers", off)).rejects.toThrow("MCP sign-in unavailable.");
    await host.call("close", off);
    const id = await host.call("open", { enableConfigDiscovery: true }, []);
    expect(await host.call("mcpSignInServers", id)).toEqual(["private-server"]);
    await expect(host.call("mcpLogin", id, "other-private-server")).rejects.toThrow("MCP sign-in unavailable.");
    expect(await host.call("mcpLogin", id, "private-server")).toBeNull();
    await host.call("close", id);
    await expect(host.call("mcpLogin", id, "private-server")).rejects.toThrow("MCP sign-in unavailable.");
  });

  it.each(["no-policy", "invalid-login", "login-error"])("sanitizes sign-in errors for %s", async (cliPath) => {
    await host.call("connect", { cliPath });
    const id = await host.call("open", { enableConfigDiscovery: true }, []);
    await expect(host.call("mcpLogin", id, "private-server")).rejects.toThrow(/^MCP sign-in unavailable\.$/);
    expect(await host.call("connectorDiagnostics", id)).toMatchObject({ mcpStatus: "checked" });
  });

  it("reports MCP diagnostic failures without exposing errors or starting servers", async () => {
    await host.call("connect", { cliPath: "mcp-status-error" });
    const session = await host.call("open", {}, []);
    const result = await host.call("connectorDiagnostics", session);
    expect(result).toMatchObject({ mcpStatus: "error", sessionStatus: "checked" });
    expect(result).not.toHaveProperty("mcpServers");
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it("does not start a session if user MCP configuration cannot be disabled", async () => {
    await host.call("connect", { cliPath: "mcp-config-error" });
    const diagnostics = await host.call("connectorDiagnostics");
    expect(diagnostics).toMatchObject({ session: "no active chat", mcpStatus: "error" });
    expect(diagnostics).not.toHaveProperty("mcpServers");
    expect(JSON.stringify(diagnostics)).not.toContain("sensitive");
    await expect(host.call("open", {}, [])).rejects.toThrow();
  });

  it("reports the MCP tool allowlist actually applied to the active chat", async () => {
    await host.call("connect", { cliPath: "fixture" });
    const session = await host.call("open", { enableConfigDiscovery: true }, []);
    expect(await host.call("connectorDiagnostics", session)).toMatchObject({ sessionMcpToolsAllowed: true });
  });

  it.each(connectorCases)("initializes and diagnoses $mode", async ({ mode, warning, diagnostics }) => {
    await host.call("connect", { cliPath: mode, managedConnectors: true });
    const session = await host.call("open", { managedConnectors: true, enableConfigDiscovery: true }, []);
    const result = await host.call("connectorInitialization", session);
    expect(result).toEqual(warning ? { warning: expect.stringMatching(warning) } : {});
    expect(JSON.stringify(result)).not.toMatch(/sensitive|private/);
    expect(await host.call("connectorDiagnostics", session)).toEqual(diagnostics);
  });

  it("reports the catalog RPC failure without exposing connector identifiers or errors", async () => {
    await host.call("connect", { cliPath: "connector-list-error", managedConnectors: true });
    const session = await host.call("open", { managedConnectors: true, enableConfigDiscovery: true }, []);
    const result = await host.call("connectorInitialization", session);
    expect(result).toEqual({ warning: expect.stringMatching(/loading the catalog \(RPC -32603\)/) });
    expect(JSON.stringify(result)).not.toMatch(/sensitive|private/);
  });

  it("does not allow unrelated MCP tools just to enable cloud connectors", async () => {
    await host.call("connect", { cliPath: "connector-enabled", managedConnectors: true });
    const session = await host.call("open", { managedConnectors: true }, []);
    expect(await host.call("connectorInitialization", session)).toEqual({
      warning: expect.stringContaining("Use my Copilot configuration"),
    });
  });

  it.each([
    ["ambiguous", { discovery: "enabled", matchingAccounts: 2, catalog: "not-checked" }],
    ["catalog-error", { discovery: "enabled", matchingAccounts: 1, catalog: "error" }],
    ["discovery-error", { discovery: "error", catalog: "not-checked" }],
  ])("reports %s without leaking error text or guessing an account", async (fixture, expected) => {
    await host.call("connect", { cliPath: fixture });
    const result = await host.call("connectorDiagnostics");
    expect(result).toMatchObject(expected);
    expect(JSON.stringify(result)).not.toMatch(/sensitive|private-(?!server)/);
  });

  it.each([
    ["capability-error", { session: "error", sessionStatus: "checked" }],
    ["status-error", { session: "disabled", sessionStatus: "error" }],
  ])("reports session %s independently", async (fixture, expected) => {
    await host.call("connect", { cliPath: fixture });
    const session = await host.call("open", {}, []);
    const result = await host.call("connectorDiagnostics", session);
    expect(result).toMatchObject(expected);
    if (fixture === "status-error") expect(result).not.toHaveProperty("cloudServers");
    expect(JSON.stringify(result)).not.toContain("sensitive");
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
