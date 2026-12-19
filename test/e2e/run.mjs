// After npm run build, pass the SDK-pinned CLI's npm-loader.js (see e2e.yml).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { join, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { endpoint } from "./endpoint.mjs";
import { configureBridge } from "./bridge.cjs";
import { loadPlugin } from "./plugin.mjs";

const cliPath = resolve(process.argv[2]);
const sdk = new URL("../../node_modules/@microsoft/copilot-sdk/package.json", import.meta.url);
const { copilotCliVersion } = JSON.parse(fs.readFileSync(sdk, "utf8"));
const vaultTools = [
  "vault_search", "vault_read_note", "vault_list", "vault_active_note",
  "vault_create_note", "vault_edit_note", "vault_append_note", "text_count",
];
const userTools = ["one-probe_one", "two-probe_two"];

function configureServers(home, url) {
  const config = join(home, ".copilot");
  fs.mkdirSync(config);
  const log = join(home, "starts");
  const local = name => ({
    type: "local", command: process.execPath,
    args: [join(import.meta.dirname, "mcp.mjs"), name, log], tools: ["*"],
  });
  const mcpServers = {
    one: local("one"), two: local("two"),
    locked: { type: "http", url: url + "/mcp", tools: ["*"] },
  };
  fs.writeFileSync(join(config, "mcp-config.json"), JSON.stringify({ mcpServers }));
  return log;
}

async function signIn(service, model) {
  const servers = await service.mcpSignInServers();
  assert.deepEqual(servers.map(server => server.name), ["locked"]);
  assert.equal(model.registrations, 0, "Read-only checks started OAuth");
  const login = await servers[0].start();
  assert.ok(login.origin === "https://example.invalid", "Unexpected authorization origin");
  // Simulate browser consent locally. Never request the authorization endpoint
  // or print the URL, state, code, or credentials, even on failure.
  let callback;
  login.open({ open(value) {
    const params = new URL(value).searchParams;
    callback = new URL(params.get("redirect_uri"));
    callback.searchParams.set("state", params.get("state"));
    callback.searchParams.set("code", randomUUID());
  } });
  const ok = await fetch(callback, { redirect: "manual", signal: AbortSignal.timeout(5000) })
    .then(response => response.ok, () => false);
  assert.ok(ok, "CLI loopback callback failed");
  const deadline = Date.now() + 15_000;
  while (true) {
    const { mcpServerStates } = await service.connectorDiagnostics();
    if (!mcpServerStates["needs-auth"] && mcpServerStates.connected >= 3) break;
    assert.ok(Date.now() < deadline, "Expected the authenticated server to connect");
    await delay(100);
  }
}

async function exercise(home, model, agentMode) {
  const vault = join(home, "vault");
  fs.mkdirSync(vault);
  const starts = configureServers(home, model.url);
  const { plugin, calls, file } = loadPlugin(vault);
  await plugin.onload();
  const { service, store } = plugin;
  const opens = configureBridge(service, home, model.url + "/v1", agentMode);
  const prefix = agentMode ? "obsidian_vault-" : "";
  let sequence = 0;

  async function turn(tool, decisions, content) {
    const args = { path: "smoke-test.md", ...(content && { content }) };
    const request = { id: "call_" + ++sequence, name: prefix + tool, args };
    model.turn = request;
    const prompts = [];
    const sending = service.send("fixture " + sequence);
    const deadline = Date.now() + 60_000;
    while (store.getState().busy) {
      assert.ok(Date.now() < deadline, "Timed out waiting for " + request.name);
      const prompt = store.getState().permission;
      if (prompt) {
        const expected = decisions[prompts.length];
        prompts.push(prompt.kind);
        service.resolvePermission(prompt.id, expected?.[0] === prompt.kind ? expected[1] : "deny");
      }
      await delay(25);
    }
    assert.equal(await sending, true);
    const message = store.getState().messages.at(-1);
    assert.ok(request.tools, "No model request with tools. " + JSON.stringify(message.error));
    // ACP manages its own MCP configuration and also exposes native tools.
    const expected = vaultTools.map(name => prefix + name);
    if (agentMode || plugin.settings.loadUserConfig) expected.push(...userTools);
    if (agentMode) {
      for (const name of expected) assert.ok(request.tools.includes(name), "Missing " + name);
    } else {
      assert.deepEqual(request.tools.sort(), expected.sort());
    }
    assert.deepEqual(prompts, decisions.map(([kind]) => kind));
    const invocation = message.toolCalls.find(call => call.id === request.id);
    assert.equal(invocation?.name, request.name);
    assert.deepEqual(invocation.args, args);
    const denied = decisions.some(([, decision]) => decision === "deny");
    if (denied && !agentMode) {
      assert.equal(invocation.status, "declined");
      assert.equal(invocation.error, undefined);
      assert.equal(invocation.result, undefined);
      assert.equal(message.error, undefined);
      assert.equal(message.incomplete, undefined);
    } else {
      assert.equal(invocation.status, denied ? "failed" : "done");
    }
  }

  try {
    await plugin.updateSettings({ cliPath, nodePath: process.execPath, logLevel: "off", agentMode, loadUserConfig: false });
    fs.writeFileSync(file, "before");
    await service.connect();
    const state = store.getState();
    assert.equal(state.connection, "ready", JSON.stringify(state.connectionError));
    assert.equal(state.cliVersion, copilotCliVersion);

    const agentApproval = agentMode ? [["mcp", "once"]] : [];
    await turn("vault_read_note", agentApproval);
    assert.deepEqual(calls, ["read"]);
    if (!agentMode) {
      assert.equal(fs.existsSync(starts), false, "User servers started with discovery off");
      assert.equal(model.challenges, 0);
      assert.equal((await service.connectorDiagnostics()).sessionMcpToolsAllowed, false);
      await assert.rejects(service.mcpSignInServers());
      assert.equal(model.challenges, 0);
      assert.equal(fs.existsSync(starts), false);
    }

    await plugin.updateSettings({ loadUserConfig: true });
    service.markSessionStale();
    await turn("vault_append_note", agentMode ? [["mcp", "deny"]] : [["custom-tool", "deny"]], "blocked");
    assert.equal(opens.length, 2);
    assert.ok(opens[0].id);
    assert.deepEqual(opens[1], { resume: opens[0].id, id: opens[0].id });
    assert.deepEqual(calls, ["read"]);
    assert.equal(fs.readFileSync(file, "utf8"), "before");
    assert.ok(model.challenges > 0);
    const diagnostics = await service.connectorDiagnostics();
    if (agentMode) {
      assert.equal(diagnostics.session, "unavailable");
      await turn("vault_append_note", [...agentApproval, ["custom-tool", "deny"]], "blocked");
      assert.deepEqual(calls, ["read"]);
    } else {
      assert.equal(diagnostics.sessionMcpToolsAllowed, true);
      assert.equal(diagnostics.mcpStatus, "checked");
      assert.equal(diagnostics.mcpServerStates["needs-auth"], 1);
    }

    await turn("vault_append_note", [...agentApproval, ["custom-tool", "once"]], "approved");
    assert.deepEqual(calls, ["read", "write"]);
    assert.equal(fs.readFileSync(file, "utf8"), "before\napproved");
    if (!agentMode) {
      await signIn(service, model);
      await service.reconnect();
      await turn("vault_read_note", []);
      assert.equal((await service.connectorDiagnostics()).mcpServerStates["needs-auth"], 1,
        "Session credentials survived reconnect");
      const [server] = await service.mcpSignInServers();
      const pending = await server.start();
      await service.reconnect();
      assert.throws(() => pending.open({ open() { assert.fail("Opened a cancelled sign-in"); } }), /unavailable/);
    }
  } finally {
    console.log(`Stopping the ${agentMode ? "ACP" : "Vault"} session.`);
    await service.dispose();
  }
}

// Recursive rm applies maxRetries at every depth. A single locked file can
// multiply those waits up the directory tree, so retry only the whole removal.
async function removeHome(home) {
  for (let retries = 0; ; retries++) {
    try {
      await fs.promises.rm(home, { recursive: true, force: true });
      return;
    } catch (error) {
      if (retries >= 10 || !["EPERM", "EBUSY", "ENOTEMPTY", "EMFILE", "ENFILE"].includes(error.code)) throw error;
      await delay(100 * (retries + 1));
    }
  }
}

for (const agentMode of [false, true]) {
  const home = fs.mkdtempSync(join(tmpdir(), "gcv-e2e-"));
  // The bridge uses os.homedir() for its working directory (USERPROFILE on Windows).
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.COPILOT_HOME = join(home, ".copilot");
  const mode = agentMode ? "ACP" : "Vault";
  const model = await endpoint({ oauth: !agentMode });
  try {
    assert.equal(homedir(), home, "The SDK host must start in the isolated home");
    await exercise(home, model, agentMode);
    if (agentMode) assert.equal(model.registrations, 0, "ACP attempted interactive OAuth");
  } finally {
    try {
      await model.close();
    } finally {
      console.log(`Removing the isolated ${mode} home.`);
      await removeHome(home);
    }
  }
  console.log(`CLI ${copilotCliVersion} passed ${mode} mode.`);
}
