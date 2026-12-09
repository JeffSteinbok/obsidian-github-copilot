// Keep only typed handshake fields. All other bodies may contain private data.
const { spawn } = require("node:child_process");
const { openSync, writeSync, readFileSync } = require("node:fs");
const { StreamMessageReader, StreamMessageWriter } = require("vscode-jsonrpc/node");

const knownMethods = new Set([
  "connect", "status.get", "auth.getStatus", "models.list", "session.create", "session.resume",
  "session.send", "session.abort", "session.detach", "session.model.switchTo", "session.event",
  "session.tools.handlePendingToolCall", "session.permissions.handlePendingPermissionRequest", "runtime.shutdown",
]);
const redacted = "[redacted]";

function redactResult(method, result) {
  const protocolVersion = Number.isInteger(result?.protocolVersion) ? result.protocolVersion : undefined;
  if (method === "connect") return { protocolVersion };
  if (method === "status.get") {
    const version = typeof result?.version === "string" && /^(?:\d{1,5}\.){2}\d{1,5}$/.test(result.version)
      ? result.version : redacted;
    return { version, protocolVersion };
  }
  if (method === "auth.getStatus") {
    return {
      isAuthenticated: typeof result?.isAuthenticated === "boolean" ? result.isAuthenticated : undefined,
      login: result?.login === undefined ? undefined : redacted,
    };
  }
  if (method === "runtime.shutdown") return {};
  return redacted;
}

function record(cli, args, output) {
  if (!cli || !output) throw new Error("--proxy requires a CLI path and FAKE_CLI_TRANSCRIPT.");
  const file = openSync(output, "wx", 0o600);
  const child = spawn(/\.js$/i.test(cli) ? process.execPath : cli, /\.js$/i.test(cli) ? [cli, ...args] : args,
    { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const outbound = new Map();
  const inbound = new Map();
  let nextId = 0;

  function forward(source, destination, direction, requests, replies) {
    const reader = new StreamMessageReader(source);
    const writer = new StreamMessageWriter(destination);
    reader.listen((frame) => {
      const entry = { direction };
      if (typeof frame.method === "string") {
        entry.method = knownMethods.has(frame.method) ? frame.method : redacted;
        if (frame.id !== undefined) {
          entry.id = nextId++;
          requests.set(frame.id, { method: entry.method, id: entry.id });
        }
        if ("params" in frame) entry.params = redacted;
      } else {
        const request = replies.get(frame.id);
        replies.delete(frame.id);
        Object.assign(entry, request);
        if ("error" in frame) {
          entry.error = { code: Number.isInteger(frame.error?.code) ? frame.error.code : -32603, message: redacted };
        } else {
          entry.result = redactResult(entry.method, frame.result);
        }
      }
      writeSync(file, JSON.stringify(entry) + "\n");
      void writer.write(frame).catch(() => child.kill());
    });
    reader.onError(() => child.kill());
  }

  forward(process.stdin, child.stdin, "sdk-to-cli", outbound, inbound);
  forward(child.stdout, process.stdout, "cli-to-sdk", inbound, outbound);
  process.stdin.on("end", () => child.stdin.end());
  process.once("SIGTERM", () => child.kill());
  child.once("error", () => process.exit(1));
  child.once("close", (code) => {
    process.exitCode = code ?? 1;
    process.stdin.destroy();
  });
}

function loadReplay(file) {
  const responses = new Map();
  for (const line of readFileSync(file, "utf8").trim().split("\n")) {
    const entry = JSON.parse(line);
    if (entry.direction !== "cli-to-sdk" || entry.id === undefined || !entry.method) continue;
    const matches = responses.get(entry.method) ?? [];
    matches.push(entry);
    responses.set(entry.method, matches);
  }
  return (method) => responses.get(method)?.shift();
}

module.exports = { loadReplay, record, redacted };
