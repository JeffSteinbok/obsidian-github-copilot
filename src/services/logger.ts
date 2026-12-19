import { isCopilotErrorKind, safeVersion } from "./errors";

export const LOG_LEVELS = ["off", "error", "warn", "info", "debug"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
type EnabledLevel = Exclude<LogLevel, "off">;
type LogValue = string | number | boolean | undefined;

const MAX_ENTRIES = 200;
const MAX_CHARS = 64 * 1024;
const CONSOLE_LIMIT = 200;
const CONSOLE_WINDOW_MS = 60_000;
const events = new Set([
  "connection.start", "connection.ready", "connectors.diagnostics", "session.close-failed",
  "session.resume-failed", "session.open-cancelled", "error.connection", "error.turn", "turn.idle",
  "host.stop-failed", "host.cleanup-failed", "host.stderr-unavailable", "host.exit",
  "host.transport-failed", "host.ready", "host.write-failed", "event.handler-failed",
]);
const numericFields = new Set([
  "modelCount", "accountCount", "matchingAccounts", "connectedCount", "runtimeServers",
  "mcpConnected", "mcpFailed", "mcpNeedsAuth", "statusCode", "rpcCode", "protocolFound",
  "protocolNeeded", "exitCode",
]);
const booleanFields = new Set(["nodeOverride", "cliOverride", "desktop", "sessionMcpToolsAllowed", "ready", "timeout"]);
const errorCodes = ["EPIPE", "EACCES", "EPERM", "ENOENT", "ENOTDIR", "EISDIR", "ENOMEM", "ECONNRESET", "ERR_STREAM_DESTROYED", "ERR_INVALID_ARG_TYPE"];
const stringFields: Record<string, readonly string[]> = {
  authType: ["unknown", "user", "env", "gh-cli", "hmac", "api-key", "token", "account", "token-provider", "copilot-api-token"],
  discovery: ["enabled", "disabled", "unavailable", "error"],
  catalog: ["checked", "not-checked", "error"],
  session: ["enabled", "disabled", "unavailable", "no active chat", "error"],
  sessionStatus: ["checked", "not-checked", "error"],
  sessionAccount: ["selected", "not selected"],
  mcpStatus: ["checked", "not-checked", "error"],
  boundary: ["spawn", "stdin", "stdout"],
  code: errorCodes,
  errorType: ["authentication", "authorization", "policy", "rate_limit", "quota", "session_limits", "query", "context_limit", "unrecognized"],
  errorCode: ["no_account", "rate_limited", "user_model_rate_limited", "user_global_rate_limited", "user_weekly_rate_limited", "integration_rate_limited", "ai_credit_soft_cap_exhausted", "misalignment_policy_violation", "cyber_policy", "quota_exceeded", "unrecognized"],
  phase: ["spawn", "handshake", "status", "catalog", "open", "send"],
  hint: ["broken-pipe", "protocol-mismatch", "module-not-found", "invalid-option", "unsupported-runtime", "permission-denied"],
  signal: ["SIGHUP", "SIGINT", "SIGQUIT", "SIGKILL", "SIGTERM", "SIGABRT", "SIGSEGV", "SIGPIPE"],
};

function safeFields(fields: Record<string, LogValue>): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "number" && Number.isSafeInteger(value) && (numericFields.has(key) || key === "code")) safe[key] = value;
    else if (typeof value === "boolean" && booleanFields.has(key)) safe[key] = value;
    else if (typeof value === "string" && (
      (key === "kind" && isCopilotErrorKind(value)) ||
      (key === "nodeVersion" && safeVersion(value) === value) ||
      (Object.hasOwn(stringFields, key) && stringFields[key].includes(value))
    )) safe[key] = value;
  }
  return safe;
}

/** Records fixed events and allowlisted metadata, never SDK messages or tool data. */
export class Logger {
  private readonly entries: string[] = [];
  private chars = 0;
  private consoleWindow = 0;
  private consoleCount = 0;

  constructor(private readonly level: () => LogLevel) {}

  clear(): void {
    this.entries.length = 0;
    this.chars = 0;
  }

  recent(): string {
    if (this.level() === "off") this.clear();
    return this.entries.join("\n");
  }

  log(level: EnabledLevel, event: string, fields: Record<string, LogValue> = {}): void {
    const configuredLevel = this.level();
    if (configuredLevel === "off") {
      this.clear();
      return;
    }
    if (LOG_LEVELS.indexOf(level) > LOG_LEVELS.indexOf(configuredLevel) || !events.has(event)) return;
    const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...safeFields(fields) });
    this.entries.push(line);
    this.chars += line.length + 1;
    while (this.entries.length > MAX_ENTRIES || this.chars > MAX_CHARS) {
      this.chars -= this.entries.shift()!.length + 1;
    }
    if (level !== "error" && configuredLevel !== "debug") return;
    const now = Date.now();
    if (now - this.consoleWindow >= CONSOLE_WINDOW_MS || now < this.consoleWindow) {
      this.consoleWindow = now;
      this.consoleCount = 0;
    }
    if (this.consoleCount++ >= CONSOLE_LIMIT) return;
    const message = `[GitHub Copilot Vault Agent] ${line}`;
    if (level === "error") console.error(message);
    else if (level === "warn") console.warn(message);
    else if (level === "info") console.info(message);
    else console.debug(message);
  }
}

export function errorCode(error: unknown): string | number | undefined {
  if (typeof error !== "object" || !error || !("code" in error)) return undefined;
  const code = error.code;
  if (typeof code === "number" && Number.isSafeInteger(code)) return code;
  return typeof code === "string" && errorCodes.includes(code) ? code : undefined;
}
