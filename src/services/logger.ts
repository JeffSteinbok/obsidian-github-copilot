import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export const LOG_LEVELS = ["off", "error", "warn", "info", "debug"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
type EnabledLevel = Exclude<LogLevel, "off">;
type LogValue = string | number | boolean | undefined;
const MAX_BYTES = 1024 * 1024;

export function logDirectory(): string {
  const home = homedir();
  if (process.platform === "darwin") return join(home, "Library", "Logs", "GitHub Copilot Vault Agent");
  const base = process.platform === "win32" ? process.env.LOCALAPPDATA : process.env.XDG_STATE_HOME;
  return join(base && isAbsolute(base) ? base : join(home, process.platform === "win32" ? "AppData/Local" : ".local/state"),
    "github-copilot-vault-agent", "logs");
}

/** Log fixed event names and allowlisted metadata only, never SDK error messages or tool data. */
export class Logger {
  private warned = false;

  constructor(private readonly level: () => LogLevel, private readonly directory = logDirectory()) {}

  log(level: EnabledLevel, event: string, fields: Record<string, LogValue> = {}): void {
    const configuredLevel = this.level();
    if (LOG_LEVELS.indexOf(level) > LOG_LEVELS.indexOf(configuredLevel)) return;
    const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...fields });
    if (level === "error") {
      console.error(`[GitHub Copilot Vault Agent] ${line}`);
    } else if (configuredLevel === "debug") {
      if (level === "warn") console.warn(`[GitHub Copilot Vault Agent] ${line}`);
      else console.debug(`[GitHub Copilot Vault Agent] ${line}`);
    }
    if (Buffer.byteLength(line) + 1 > MAX_BYTES) return;
    try {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      if (!lstatSync(this.directory).isDirectory()) throw new Error("Unsafe log directory");
      const current = join(this.directory, "copilot.log");
      const existing = lstatSync(current, { throwIfNoEntry: false });
      if (existing && (!existing.isFile() || existing.nlink !== 1)) throw new Error("Unsafe log file");
      if (existing && existing.size + Buffer.byteLength(line) + 1 > MAX_BYTES) {
        renameSync(current, join(this.directory, "copilot.previous.log"));
      }
      const file = openSync(current, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0), 0o600);
      try {
        const stat = fstatSync(file);
        if (!stat.isFile() || stat.nlink !== 1) throw new Error("Unsafe log file");
        writeFileSync(file, `${line}\n`);
      } finally {
        closeSync(file);
      }
      this.warned = false;
    } catch {
      if (configuredLevel === "debug" && !this.warned) {
        console.warn("[GitHub Copilot Vault Agent] Could not write the local diagnostic log.");
        this.warned = true;
      }
    }
  }
}

export function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || !error || !("code" in error)) return undefined;
  const code = error.code;
  return typeof code === "string" && /^(EPIPE|EACCES|EPERM|ENOENT|ENOTDIR|EISDIR|ENOMEM|ECONNRESET|ERR_STREAM_DESTROYED|ERR_INVALID_ARG_TYPE)$/.test(code)
    ? code : undefined;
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
