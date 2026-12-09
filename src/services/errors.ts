import type { PathResolution } from "./cliPath";
import type { DOCS } from "./docs";

export type ErrorAction = "open-settings" | "open-docs" | "reconnect" | "retry" | "switch-model" |
  "open-url" | "report-bug" | "copy-diagnostics" | "stop" | "new-chat";

export type ErrorPhase = "spawn" | "handshake" | "status" | "catalog" | "open" | "send";
type ErrorData = {
  errorType?: string;
  errorCode?: string;
  remediation?: string;
  dlpBlock?: string;
  statusCode?: number;
  url?: string;
  eligibleForAutoSwitch?: boolean;
  providerErrorCode?: string;
};

export interface SerializedSdkError {
  phase?: ErrorPhase;
  rpcCode?: number;
  connection?: "closed" | "disposed";
  data?: ErrorData;
  protocol?: { found?: number; min: number; max: number };
  nodeVersion?: string;
  cliVersion?: string;
  hint?: string;
  kind?: CopilotErrorKind;
  seconds?: number;
  signal?: string;
  exitCode?: number;
}

const reconnect = ["reconnect", "open-docs"] as const;
const setup = ["open-settings", "open-docs"] as const;
const report = ["report-bug", "copy-diagnostics"] as const;
const githubSettings = "https://github.com/settings/";

const presentations = {
  "cli-not-found": ["Couldn't find the GitHub Copilot CLI. Install it or set its full path in Settings.", "cliPath", [...setup, "reconnect"]],
  "cli-not-executable": ["The configured Copilot CLI path needs to point to an executable file.", "cliPath", setup],
  "cli-unsupported-shim": ["Copilot cannot start a Windows .cmd or .ps1 shim directly. Select copilot.exe or the CLI's .js entry.", "cliPath", setup],
  "cli-protocol-mismatch": ["This Copilot CLI protocol is unsupported.", "protocol", [...reconnect, ...report]],
  "cli-start-failed": ["The Copilot CLI could not start. Check that it runs in a terminal and that Node.js is current.", "cliPath", [...reconnect, ...report]],
  "node-not-found": ["Couldn't find standalone Node.js. Install it or set its full path in Settings.", "node", [...setup, "reconnect"]],
  "node-invalid": ["The configured Node.js path did not start the host. Set it to the standalone node executable.", "node", setup],
  "node-unsupported": ["Use Node.js 20.19 or later in the 20.x line, or 22.12 or newer.", "node", [...setup, "reconnect"]],
  "not-signed-in": ["Copilot isn't signed in. Run copilot in a terminal, use /login, then reconnect.", "login", reconnect],
  "no-access": ["This GitHub account doesn't have Copilot access for this feature. Check your subscription or switch accounts.", "access", ["open-url", ...reconnect]],
  "policy-blocked": ["Your organization's Copilot policy blocked this request.", "access", ["open-docs", ...report]],
  "rate-limited": ["You've hit a Copilot rate limit. Try again later or pick another model.", "quota", ["retry", "switch-model", "open-docs", ...report]],
  "quota-exhausted": ["You've used your Copilot request or credit allowance. Pick an included model or check your plan.", "quota", ["switch-model", "open-url", "open-docs", ...report]],
  "model-unavailable": ["This model is unavailable to your account. Copilot switched to the default model.", "model", ["retry", "switch-model", "open-docs", ...report]],
  network: ["Couldn't reach GitHub Copilot. Check your network or proxy, then try again.", "network", ["retry", "open-docs", ...report]],
  timeout: ["Copilot took too long to respond. Try again or raise Connection timeout in Settings.", "stopped", ["reconnect", ...setup, ...report]],
  "cli-exited": ["The Copilot CLI stopped unexpectedly. Reconnect to continue.", "stopped", [...reconnect, ...report]],
  "host-exited": ["Copilot's Node.js process stopped unexpectedly. Reconnect to continue.", "stopped", [...reconnect, ...report]],
  "tool-failed": ["A Copilot tool failed.", "troubleshooting", ["open-docs", ...report]],
  stalled: ["Copilot hasn't responded recently.", "stopped", ["stop", ...reconnect]],
  unknown: ["Copilot reported an unexpected error.", "troubleshooting", ["retry", "open-docs", ...report]],
} as const satisfies Record<string, readonly [string, keyof typeof DOCS, readonly ErrorAction[]]>;

export type CopilotErrorKind = keyof typeof presentations;

export function isCopilotErrorKind(value: unknown): value is CopilotErrorKind {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(presentations, value);
}
export interface CopilotError {
  kind: CopilotErrorKind;
  scope: "connection" | "turn";
  message: string;
  actions: readonly ErrorAction[];
  docs: keyof typeof DOCS;
  url?: string;
  facts: Record<string, string | number | boolean | undefined>;
  reportable: boolean;
}

export class SdkFailure extends Error {
  constructor(message: string, readonly info: SerializedSdkError) {
    super(message);
  }
}

export function startupIssue(text: string): string | undefined {
  if (/EPIPE|broken[- ]pipe/i.test(text)) return "broken-pipe";
  if (/protocol version mismatch|protocol-mismatch/i.test(text)) return "protocol-mismatch";
  if (/MODULE_NOT_FOUND|Cannot find module/.test(text)) return "module-not-found";
  if (/bad option|unknown option|unrecognized option/i.test(text)) return "invalid-option";
  if (/not supported|unsupported node/i.test(text)) return "unsupported-runtime";
  if (/Permission denied|EACCES|EPERM/.test(text)) return "permission-denied";
  return undefined;
}

const unavailableModel = /^(?:(?:Request session\.create failed with message: )?session construction failed: |Execution failed: )?Model "([a-z0-9][a-z0-9._:/-]{0,100})" is not available\.?$/i;

const safeCode = (value: unknown) => typeof value === "string" && /^[a-z][a-z0-9_-]{0,63}$/i.test(value) ? value : undefined;
export const safeVersion = (value: unknown) => typeof value === "string" &&
  /^v?\d{1,5}\.\d{1,5}(?:\.\d{1,5})?(?:[-+][a-z0-9.-]{1,30})?$/i.test(value) ? value : undefined;

function allowedUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value);
    if (url.origin === "https://github.com" && !url.username && !url.password) return url.href;
  } catch {
    // Some server errors contain a relative or malformed URL.
  }
}

function readData(value: unknown): ErrorData | undefined {
  if (typeof value !== "object" || !value) return;
  const data = value as Record<string, unknown>;
  return {
    errorType: safeCode(data.errorType),
    errorCode: safeCode(data.errorCode),
    remediation: safeCode(data.remediation),
    dlpBlock: safeCode(data.dlpBlock),
    statusCode: typeof data.statusCode === "number" ? data.statusCode : undefined,
    url: allowedUrl(data.url),
    eligibleForAutoSwitch: typeof data.eligibleForAutoSwitch === "boolean" ? data.eligibleForAutoSwitch : undefined,
    providerErrorCode: safeCode(data.providerErrorCode),
  };
}

export function serializeError(error: unknown, phase?: ErrorPhase): SdkFailure {
  if (error instanceof SdkFailure) return error;
  const record = error && typeof error === "object" ? error as Record<string, unknown> : {};
  const message = typeof record.message === "string" ? record.message : "";
  const match = /SDK supports versions (\d+)-(\d+), but server (?:reports version (\d+)|does not report a protocol version)/i.exec(message);
  const closed = /^(?:Connection is closed\.?|Pending response rejected since connection got disposed\.?|Client not connected|Session is disconnected|Session disconnected while waiting for a response\.?)$/i.test(message);
  return new SdkFailure(message, {
    phase,
    rpcCode: typeof record.code === "number" ? record.code : undefined,
    connection: /^Connection is disposed\.?$/i.test(message) ? "disposed" : closed ? "closed" : undefined,
    data: readData(record.data),
    protocol: match ? { min: Number(match[1]), max: Number(match[2]), found: match[3] ? Number(match[3]) : undefined } : undefined,
    hint: phase === "handshake" || phase === "spawn" ? startupIssue(message) : undefined,
  });
}

function identify(info: SerializedSdkError, message: string, transport: boolean): CopilotErrorKind {
  const data = info.data ?? {};
  if (isCopilotErrorKind(info.kind)) return info.kind;
  if (info.protocol) return "cli-protocol-mismatch";
  if (info.connection && info.phase !== "handshake" && info.phase !== "spawn") return "cli-exited";
  if (data.remediation === "sign_in" || data.errorType === "authentication" || data.errorCode === "no_account" || data.statusCode === 401) return "not-signed-in";
  if (data.errorType === "policy" || data.dlpBlock || /^(cyber_policy|misalignment_policy_violation)$/.test(data.errorCode ?? "")) return "policy-blocked";
  if (data.remediation === "switch_account" || data.errorType === "authorization" || data.statusCode === 403) return "no-access";
  if (data.errorType === "rate_limit" || data.statusCode === 429 || /^(?:[a-z]+_)*rate_limited$/.test(data.errorCode ?? "")) return "rate-limited";
  if (data.errorType === "quota" || data.errorType === "session_limits" || data.statusCode === 402 || data.errorCode === "ai_credit_soft_cap_exhausted") return "quota-exhausted";
  if (unavailableModel.test(message) || data.providerErrorCode === "model_not_supported") return "model-unavailable";
  if (transport || /"kind"\s*:\s*"network"|\b(?:ECONNREFUSED|ENOTFOUND|ETIMEDOUT|ECONNRESET|EAI_AGAIN)\b/.test(message)) return "network";
  if (/\b(?:Not authenticated|Bad credentials|not signed in)\b|\(401\)/i.test(message)) return "not-signed-in";
  if (/^Timeout waiting for CLI server/i.test(message)) return "timeout";
  if (/^Timeout after \d+ms waiting for (?:response completion|session\.idle)/i.test(message)) return "network";
  return info.phase === "handshake" || info.phase === "spawn" ? "cli-start-failed" : "unknown";
}

const logTypes = new Set(["authentication", "authorization", "policy", "rate_limit", "quota", "session_limits", "query", "context_limit"]);
const logCodes = /^(no_account|rate_limited|user_(model|global|weekly)_rate_limited|integration_rate_limited|ai_credit_soft_cap_exhausted|misalignment_policy_violation|cyber_policy|quota_exceeded)$/;
const logEnum = (value: string | undefined, allowed: boolean) => value && (allowed ? value : "unrecognized");

export function classifyError(error: unknown, scope: CopilotError["scope"], transport = false): CopilotError {
  const { message: raw, info } = serializeError(error);
  const kind = identify(info, raw, transport);
  const [defaultMessage, docs, defaultActions] = presentations[kind];
  let message: string = defaultMessage;
  let actions: readonly ErrorAction[] = defaultActions;
  let url: string | undefined;
  if (scope === "connection") actions = actions.map((action) => action === "retry" ? "reconnect" : action);
  if (scope === "turn" && (kind === "not-signed-in" || kind === "no-access")) actions = [...actions, ...report];
  const protocol = info.protocol;
  if (kind === "cli-protocol-mismatch" && protocol) {
    const needed = protocol.min === protocol.max ? protocol.min : `${protocol.min}–${protocol.max}`;
    const version = safeVersion(info.cliVersion);
    const found = protocol.found === undefined ? "didn't report a protocol version" : `uses protocol ${protocol.found}`;
    const upgradePlugin = protocol.found !== undefined && protocol.found > protocol.max;
    message = `Copilot CLI${version ? ` ${version}` : ""} ${found}. This plugin needs protocol ${needed}. ${upgradePlugin ? "Update the plugin." : "Run copilot update."}`;
  } else if (kind === "node-unsupported" && safeVersion(info.nodeVersion)) {
    message = `Node.js ${info.nodeVersion} is unsupported. ${message}`;
  } else if (kind === "cli-start-failed" && info.hint) {
    message = `The Copilot CLI could not start (${info.hint}). Check that it runs in a terminal and that Node.js is current.`;
  } else if (kind === "stalled" && info.seconds) {
    const minutes = info.seconds / 60;
    message = `Copilot hasn't responded for ${Number(minutes.toFixed(1))} minutes.`;
  } else if (kind === "timeout" && info.seconds) {
    message = `Copilot didn't respond within ${info.seconds}s. Try again or raise Connection timeout in Settings.`;
  } else if (kind === "model-unavailable") {
    const model = unavailableModel.exec(raw)?.[1];
    if (model) message = `The model "${model}" is unavailable to your account. Copilot switched to the default model.`;
  } else if (kind === "quota-exhausted") {
    url = allowedUrl(info.data?.url) ?? `${githubSettings}billing`;
  } else if (kind === "no-access") {
    url = `${githubSettings}copilot`;
  } else if (kind === "unknown" && info.data?.errorType === "context_limit") {
    message = "This chat is too long. Start a new chat.";
    actions = ["new-chat", "open-docs", ...report];
  }
  return {
    kind, scope, message, docs, actions, url, reportable: actions.includes("report-bug"),
    facts: {
      errorType: logEnum(info.data?.errorType, logTypes.has(info.data?.errorType ?? "")),
      errorCode: logEnum(info.data?.errorCode, logCodes.test(info.data?.errorCode ?? "")),
      statusCode: info.data?.statusCode,
      phase: info.phase, hint: info.hint, rpcCode: info.rpcCode, protocolFound: protocol?.found,
      protocolNeeded: protocol?.min, signal: info.signal, exitCode: info.exitCode, timeout: kind === "timeout" || undefined,
    },
  };
}

export const failure = (kind: CopilotErrorKind, facts: SerializedSdkError = {}) => new SdkFailure("", { ...facts, kind });


export function pathFailure({ problem }: Extract<PathResolution, { problem: string }>, runtime: "cli" | "node"): CopilotError {
  let kind: CopilotErrorKind;
  if (runtime === "node") {
    kind = problem === "missing" || problem === "relative" ? "node-not-found" : "node-invalid";
  } else {
    kind = problem === "shim" ? "cli-unsupported-shim"
      : problem === "relative" || problem === "missing" ? "cli-not-found" : "cli-not-executable";
  }
  const error = classifyError(failure(kind), "connection");
  if (problem === "relative") error.message = `Enter the full path to ${runtime === "cli" ? "the Copilot CLI" : "standalone Node.js"} in Settings.`;
  return error;
}
