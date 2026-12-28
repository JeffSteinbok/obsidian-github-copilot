#!/usr/bin/env node
// A stdio fixture for the SDK's Copilot CLI contract.
const { appendFileSync } = require("node:fs");
const { setTimeout: sleep } = require("node:timers/promises");
const rpc = require("vscode-jsonrpc/node");

const [, , first, cli, ...args] = process.argv;
if (first === "--proxy") {
  require("./cli-transcript.cjs").record(cli, args, process.env.FAKE_CLI_TRANSCRIPT);
} else {
  serve();
}

function serve() {
  const mode = process.env.FAKE_CLI_SCENARIO ?? "ok";
  const protocolVersion = { proto3: 3, proto5: 5, "proto-none": undefined }[mode];
  const protocol = mode.startsWith("proto") ? protocolVersion : 4;
  const version = "9.9.9-fake";
  if (process.argv.includes("--version")) {
    console.log(`GitHub Copilot CLI ${version}.`);
    process.exit(0);
  }

  function log(event) {
    if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${process.pid} ${process.ppid} ${event}\n`);
  }
  log(`start ${mode} ${process.env.FAKE_CONFIGURED_NODE ?? ""}`);
  log(`args ${process.argv.slice(2).join(" ")}`);
  const replay = mode === "replay" ? require("./cli-transcript.cjs") : undefined;
  const replayResponse = replay?.loadReplay(process.env.FAKE_CLI_TRANSCRIPT);
  if (mode === "exit-at-start") {
    process.stderr.write("Error: Cannot find module '/private/fixture/index.js'\n");
    process.exit(1);
  }

  const connection = rpc.createMessageConnection(
    new rpc.StreamMessageReader(process.stdin), new rpc.StreamMessageWriter(process.stdout),
  );
  process.stdin.on("end", () => process.exit(0));
  let sequence = 0;
  let parentId = null;
  let requests = 0;
  let aborted = false;
  const callbacks = new Map();

  function request(sessionId, type, data) {
    return new Promise((resolve) => {
      callbacks.set(data.requestId, resolve);
      event(sessionId, type, data);
    });
  }

  function event(sessionId, type, data, extra = {}) {
    const id = `e${sequence++}`;
    void connection.sendNotification("session.event", { sessionId, event: {
      id, parentId, timestamp: new Date().toISOString(), type, data, ...extra,
    } });
    parentId = id;
  }

  const failures = {
    rate: { errorType: "rate_limit", errorCode: "user_model_rate_limited", statusCode: 429, message: "Wait 37 minutes." },
    quota: { errorType: "quota", statusCode: 402, message: "Premium quota exhausted.", url: "https://github.com/settings/billing/plans" },
    credits: { errorType: "session_limits", errorCode: "ai_credit_soft_cap_exhausted", message: "Credit limit reached." },
    auth: { errorType: "authentication", errorCode: "no_account", remediation: "sign_in", message: "This session is not signed in." },
    authz: { errorType: "authorization", statusCode: 403, remediation: "switch_account", message: "This account has no access." },
    model: { errorType: "query", message: 'Execution failed: Model "gpt-does-not-exist" is not available.' },
    policy: { errorType: "policy", errorCode: "cyber_policy", message: "Blocked by policy." },
    unknown: { errorType: "unexpected", message: "Private note contents at /private/path.txt" },
    network: { errorType: "query", message: "Execution failed: Failed to get response from the AI model; retried 5 times [ECONNREFUSED]" },
  };

  async function runTurn(sessionId, messageId) {
    event(sessionId, "user.message", { messageId });
    event(sessionId, "assistant.message_delta", { messageId: "answer", deltaContent: "Partial answer." }, { ephemeral: true });
    await sleep(25);
    if (aborted || mode === "hang") return;
    if (mode === "crash") process.exit(3);
    if (mode === "network") {
      event(sessionId, "model.call_failure", { failureKind: "transport" });
      event(sessionId, "session.info", { infoType: "model_retry", message: "Retrying" });
    }
    if (Object.hasOwn(failures, mode)) {
      event(sessionId, "session.error", { ...failures[mode], originatingMessageId: messageId });
      await sleep(25);
      event(sessionId, "session.idle", { aborted: true }, { ephemeral: true });
      return;
    }
    if (mode === "sub-agent") {
      event(sessionId, "session.error", { errorType: "query", message: "Sub-agent failed" }, { agentId: "working-agent" });
      event(sessionId, "session.idle", {}, { ephemeral: true, agentId: "working-agent" });
    }
    if (["contract", "contract-tool-error"].includes(mode)) {
      const note = mode === "contract" ? "fixture.md" : "missing.md";
      const data = { toolCallId: "tc1", toolName: "vault_read_note", arguments: { path: note } };
      event(sessionId, "tool.execution_start", data);
      const tool = await request(sessionId, "external_tool.requested", { ...data, requestId: "read-note" });
      event(sessionId, "tool.execution_complete", {
        toolCallId: "tc1", success: !tool.error, error: tool.error ? { message: tool.error } : undefined,
      });
      if (mode === "contract") {
        await request(sessionId, "permission.requested", {
          requestId: "write-note", permissionRequest: { kind: "write", fileName: note, intention: "Update the fixture note" },
        });
      }
    }
    if (mode === "tool-error") {
      event(sessionId, "tool.execution_start", { toolCallId: "tc1", toolName: "vault_read_note", arguments: { path: "x.md" } });
      event(sessionId, "tool.execution_complete", { toolCallId: "tc1", success: false, error: { message: "Note not found: x.md" } });
    }
    event(sessionId, "assistant.message", { messageId: "answer", originatingMessageId: messageId, content: "Complete answer." });
    event(sessionId, "session.idle", {}, { ephemeral: true });
    if (mode === "crash-idle") setTimeout(() => process.exit(4), 100);
  }

  const availability = { "connector-disabled": "disabled", "connector-unavailable": "unavailable" }[mode] ?? "enabled";
  const authInfo = { type: "user", login: "fakeuser", host: "github.com" };
  const account = availability === "enabled" && mode !== "connector-no-account"
    ? { accountId: "fake-account", authInfo } : null;
  const connected = mode !== "connector-empty";
  const serverState = { "connector-server-failed": "failed", "connector-policy": "stopped" }[mode] ?? "connected";
  const reconciled = new Set();

  function connectorStatus(sessionId) {
    const selected = reconciled.has(sessionId);
    return {
      apiVersion: 1, availability, accountId: selected ? account.accountId : undefined, pendingConnections: 0,
      runtimeServers: selected && mode !== "connector-no-projection"
        ? [{ runtimeServerId: "fake-server", connectorName: "fake-service", status: serverState }] : [],
    };
  }

  connection.onRequest(async (method, params) => {
    log(method);
    if (method === "mcp.config.list") return { servers: mode === "connector-enabled"
      ? { "example-mcp": { type: "local", command: "private-command", args: [] } } : {} };
    if (method === "session.metadata.snapshot") return { mcp3pEnabled: mode !== "connector-policy" };
    if (method === "session.mcp.listConfigured") return { servers: mode === "connector-enabled"
      ? [{ name: "example-mcp", enabled: true, source: "user", live: { status: "connected" } }] : [] };
    if (replayResponse) {
      const response = replayResponse(method);
      if (response?.error) throw new rpc.ResponseError(response.error.code, response.error.message);
      if (response && response.result !== replay.redacted) return response.result;
      log(`unknown ${method}`);
      return {};
    }
    switch (method) {
      case "connect":
        if (mode === "slowconnect") await sleep(60_000);
        return { protocolVersion: protocol };
      case "status.get":
        return { version, protocolVersion: protocol };
      case "auth.getStatus":
        return { isAuthenticated: mode !== "noauth", login: authInfo.login, host: authInfo.host, authType: "user" };
      case "connectors.getAccounts":
        return { availability, accounts: account ? [account] : [] };
      case "session.connectors.getCapabilities":
        return { apiVersion: 1, availability, consentContinuation: false, opaqueAccountSelection: true,
          maxPollAttempts: 1, maxPollIntervalMs: 1000, maxDeadlineMs: 1000 };
      case "session.connectors.getAccount":
        return account;
      case "connectors.list":
      case "session.connectors.list": {
        if (!account || params.accountId !== account.accountId) throw new rpc.ResponseError(-32602, "Unknown account");
        const entry = { name: "fake-service", displayName: "Fake service", status: connected ? "connected" : "not_connected" };
        const catalog = { revision: 1, refreshedAtMs: 1 };
        return method === "connectors.list"
          ? { ...catalog, accountId: account.accountId, connectors: [entry] }
          : { ...catalog, connectors: [{ ...entry, runtimeServerIds: connected ? ["fake-server"] : [] }] };
      }
      case "session.connectors.reconcile":
        if (!account || params.accountId !== account.accountId || !connected) throw new rpc.ResponseError(-32602, "Cannot reconcile");
        reconciled.add(params.sessionId);
        return connectorStatus(params.sessionId);
      case "session.connectors.getStatus":
        return connectorStatus(params.sessionId);
      case "session.mcp.list":
        return { servers: [], host: {
          mcp3pEnabled: mode !== "connector-policy", disabledServers: [], filteredServers: [],
          clients: [], pendingConnections: [], failedServers: {}, needsAuthServers: {},
        } };
      case "models.list":
        if (mode === "catalog-offline") {
          throw new rpc.ResponseError(-32603, 'GenericFailure, {"kind":"network","message":"error sending request [ECONNREFUSED]"}');
        }
        return {
          models: [{ id: "gpt-fake", name: "GPT Fake", capabilities: { supports: {}, limits: {} } }],
          auto: { tiers: [{ id: "fusion-standard", displayName: "Standard", fusionTier: "standard" }] },
        };
      case "session.create":
      case "session.resume":
        if (params.filesystem?.trustWorkingDirectory !== undefined) {
          log(`trust ${params.filesystem.trustWorkingDirectory}`);
        }
        if (params.model === "gpt-does-not-exist") {
          throw new rpc.ResponseError(-32603, 'session construction failed: Model "gpt-does-not-exist" is not available.');
        }
        return { sessionId: params.sessionId ?? "s-1", workspacePath: "/tmp" };
      case "session.send": {
        if (mode === "send-reject") throw new rpc.ResponseError(-32603, "SDK rejected session.send.", {
          ...failures.auth, notes: "private", stack: "private", providerCallId: "private", statusCode: 401,
        });
        const messageId = `m${requests++}`;
        aborted = false;
        setTimeout(() => { void runTurn(params.sessionId, messageId); }, 10);
        return { messageId };
      }
      case "session.abort":
        aborted = true;
        return {};
      case "session.detach":
        return { success: true };
      case "session.model.switchTo":
        log(`model ${JSON.stringify(params)}`);
        return {};
      case "session.tools.handlePendingToolCall":
      case "session.permissions.handlePendingPermissionRequest":
        log(`callback ${JSON.stringify(params)}`);
        callbacks.get(params.requestId)?.(params);
        callbacks.delete(params.requestId);
        return {};
      case "runtime.shutdown":
        setTimeout(() => process.exit(0), 20);
        return {};
      default:
        log(`unknown ${method}`);
        return {};
    }
  });
  connection.listen();
}
