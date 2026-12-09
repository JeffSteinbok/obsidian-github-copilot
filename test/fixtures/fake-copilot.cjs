#!/usr/bin/env node
// A stdio fixture for the SDK's Copilot CLI contract.
const { appendFileSync } = require("node:fs");
const { setTimeout: sleep } = require("node:timers/promises");
const rpc = require("vscode-jsonrpc/node");

const mode = process.env.FAKE_MODE ?? "ok";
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
  if (mode === "tool-error") {
    event(sessionId, "tool.execution_start", { toolCallId: "tc1", toolName: "vault_read_note", arguments: { path: "x.md" } });
    event(sessionId, "tool.execution_complete", { toolCallId: "tc1", success: false, error: { message: "Note not found: x.md" } });
  }
  event(sessionId, "assistant.message", { messageId: "answer", originatingMessageId: messageId, content: "Complete answer." });
  event(sessionId, "session.idle", {}, { ephemeral: true });
  if (mode === "crash-idle") setTimeout(() => process.exit(4), 100);
}

connection.onRequest(async (method, params) => {
  log(method);
  switch (method) {
    case "connect":
      if (mode === "slowconnect") await sleep(60_000);
      return { protocolVersion: protocol };
    case "status.get":
      return { version, protocolVersion: protocol };
    case "auth.getStatus":
      return { isAuthenticated: mode !== "noauth", login: "fakeuser", authType: "user" };
    case "models.list":
      if (mode === "catalog-offline") {
        throw new rpc.ResponseError(-32603, 'GenericFailure, {"kind":"network","message":"error sending request [ECONNREFUSED]"}');
      }
      return { models: [{ id: "gpt-fake", name: "GPT Fake", capabilities: { supports: {}, limits: {} } }] };
    case "session.create":
    case "session.resume":
      if (params.model === "gpt-does-not-exist") {
        throw new rpc.ResponseError(-32603, 'session construction failed: Model "gpt-does-not-exist" is not available.');
      }
      return { sessionId: params.sessionId ?? "s-1", workspacePath: "/tmp" };
    case "session.sendAndWait":
      if (mode !== "send-reject") throw new rpc.ResponseError(-32601, "Unhandled method session.sendAndWait");
      // Exercise an RPC rejection before any events arrive.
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
    case "runtime.shutdown":
      setTimeout(() => process.exit(0), 20);
      return {};
    default:
      return {};
  }
});
connection.listen();
