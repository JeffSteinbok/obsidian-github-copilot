import { setTimeout, clearTimeout } from "node:timers";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { PermissionRequest, PermissionRequestResult, SessionEvent } from "@microsoft/copilot-sdk";
import { readJsonLines, writeJsonLine } from "./jsonLines";
import { errorCode, type Logger } from "./logger";
import { failure, SdkFailure, startupIssue } from "./errors";
import { isMessage, type Reply, type SdkCommands, type ToHost, type ToRenderer } from "./sdkProtocol";
import type { ModelOption } from "./models";

declare const GCV_SDK_HOST: string;

interface Callbacks {
  permission(request: PermissionRequest): Promise<PermissionRequestResult>;
  tool(name: string, args: unknown): Promise<unknown>;
  event(sessionId: string, event: SessionEvent): void;
  models?(options: ModelOption[]): void;
  failed(error: Error): void;
  disconnected?(): void;
}

export class SdkBridge {
  private readonly host: ChildProcessWithoutNullStreams;
  private readonly exited: Promise<void>;
  private readonly ready: Promise<void>;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private nextId = 0;
  private closed = false;
  nodeVersion?: string;
  private started = false;
  private connectedToCli = false;
  private startupStderr = "";

  get startupHint(): string | undefined { return startupIssue(this.startupStderr); }

  get canStop(): boolean { return this.started && !this.closed; }
  private termination?: Promise<void>;

  constructor(nodePath: string, env: NodeJS.ProcessEnv, private readonly callbacks: Callbacks, private readonly logger: Logger) {
    const directory = mkdtempSync(join(tmpdir(), "gcv-sdk-"));
    const script = join(directory, "host.cjs");
    const cleanup = () => {
      try {
        rmSync(script, { force: true });
        // Only remove our unique, empty directory.
        rmdirSync(directory);
      } catch (error) {
        if (errorCode(error) !== "ENOENT") logger.log("warn", "host.cleanup-failed", { code: errorCode(error) });
      }
    };
    try {
      writeFileSync(script, GCV_SDK_HOST, { flag: "wx", mode: 0o600 });
      const blocked = /^(NODE_OPTIONS|NODE_PATH|NODE_CHANNEL_FD|NODE_CHANNEL_SERIALIZATION_MODE|ELECTRON_RUN_AS_NODE)$/i;
      const childEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !blocked.test(key)));
      this.host = spawn(nodePath, [script], { cwd: homedir(), env: childEnv, windowsHide: true });
    } catch (error) {
      cleanup();
      throw error;
    }

    this.host.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      if (!this.connectedToCli) this.startupStderr = (this.startupStderr + chunk).slice(-2048);
    }).on("error", (error) => logger.log("debug", "host.stderr-unavailable", { code: errorCode(error) }));
    this.exited = new Promise((resolve) => this.host.once("close", (code, signal) => {
      cleanup();
      logger.log("debug", "host.exit", { ready: this.started, code: code ?? undefined, signal: signal ?? undefined });
      this.fail(failure(this.started ? "host-exited" : "node-invalid", {
        exitCode: code ?? undefined, signal: signal ?? undefined, hint: this.startupHint,
      }));
      resolve();
    }));
    const transportFailure = (boundary: string, error: Error) => {
      if (this.closed) return;
      const code = errorCode(error);
      logger.log("debug", "host.transport-failed", { boundary, code, ready: this.started });
      this.fail(failure(this.started ? "host-exited" : code === "ENOENT" ? "node-not-found" : "node-invalid",
        { phase: boundary === "spawn" ? "spawn" : undefined }));
    };
    this.host.on("error", (error) => transportFailure("spawn", error));
    this.host.stdin.on("error", (error) => transportFailure("stdin", error));
    this.ready = new Promise((resolve, reject) => {
      this.rejectReady = reject;
      readJsonLines(this.host.stdout, (value) => {
        if (!isMessage(value)) throw new Error("Unexpected host message");
        const message = value as ToRenderer;
        if (message.kind === "ready" && !this.started && /^\d+\.\d+\.\d+$/.test(message.nodeVersion)) {
          this.started = true;
          this.nodeVersion = message.nodeVersion;
          this.startupStderr = "";
          cleanup();
          logger.log("debug", "host.ready", { nodeVersion: message.nodeVersion });
          resolve();
        } else if (this.started) {
          this.receive(message);
        } else {
          throw new Error("Host did not complete startup");
        }
      }, (error) => transportFailure("stdout", error));
    });
    // Callers may terminate before making their first request.
    void this.ready.catch(() => undefined);
  }

  private rejectReady?: (error: Error) => void;

  async call<K extends keyof SdkCommands>(method: K, ...args: SdkCommands[K][0]): Promise<SdkCommands[K][1]> {
    await this.ready;
    if (this.closed) throw new Error("Copilot's Node.js process is closed.");
    const id = this.nextId++;
    const value = await new Promise<SdkCommands[K][1]>((resolve, reject) => {
      this.pending.set(id, { resolve: (result) => resolve(result as SdkCommands[K][1]), reject });
      this.send({ kind: "call", id, method, args } as ToHost);
    });
    if (method === "connect") {
      this.connectedToCli = true;
      this.startupStderr = "";
    }
    return value;
  }

  terminate(): Promise<void> {
    return this.termination ??= this.terminateHost();
  }

  private async terminateHost(): Promise<void> {
    this.close(new Error("Copilot's Node.js process stopped."));
    this.host.stdin.end();
    const timer = setTimeout(() => this.host.kill("SIGKILL"), 3000);
    try {
      await this.exited;
    } finally {
      clearTimeout(timer);
    }
  }

  private close(error: Error): void {
    this.closed = true;
    this.rejectReady?.(error);
    for (const callback of this.pending.values()) callback.reject(error);
    this.pending.clear();
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.close(error);
    this.callbacks.failed(error);
  }

  private send(message: ToHost): void {
    writeJsonLine(this.host.stdin, message, (error) => {
      this.logger.log("debug", "host.write-failed", { code: errorCode(error) });
      this.fail(failure("host-exited"));
    });
  }

  private receive(message: ToRenderer): void {
    if (this.closed) return;
    if (message.kind === "event") {
      this.dispatchEvent(() => this.callbacks.event(message.sessionId, message.event));
    } else if (message.kind === "models") {
      this.dispatchEvent(() => this.callbacks.models?.(message.options));
    } else if (message.kind === "disconnected") {
      this.dispatchEvent(() => this.callbacks.disconnected?.());
    } else if (message.kind === "reply") {
      const callback = this.pending.get(message.id);
      this.pending.delete(message.id);
      if ("error" in message) callback?.reject(new SdkFailure(message.error, message.info ?? {}));
      else callback?.resolve(message.value);
    } else if (message.kind === "call") {
      void this.answer(message);
    } else {
      throw new Error("Unexpected SDK host message");
    }
  }

  private dispatchEvent(handle: () => void): void {
    try {
      handle();
    } catch (error) {
      this.logger.log("warn", "event.handler-failed", { code: errorCode(error) });
    }
  }

  private async answer(message: Extract<ToRenderer, { kind: "call" }>): Promise<void> {
    let reply: Reply;
    try {
      const value = message.method === "tool"
        ? await this.callbacks.tool(...message.args)
        : await this.callbacks.permission(...message.args);
      reply = { kind: "reply", id: message.id, value };
    } catch (error) {
      reply = { kind: "reply", id: message.id, error: error instanceof Error ? error.message : String(error) };
    }
    if (!this.closed) this.send(reply);
  }
}
