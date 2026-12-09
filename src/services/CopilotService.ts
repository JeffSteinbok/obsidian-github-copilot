import { FileSystemAdapter, type App } from "obsidian";
import type { PermissionRequest, PermissionRequestResult, SessionEvent } from "@microsoft/copilot-sdk";
import { chatActions, newId, type ChatStore, type PermissionPrompt } from "../store/chatStore";
import type { CopilotVaultSettings } from "../types/settings";
import { createVaultTools, WRITE_TOOL_NAMES } from "../tools/vaultTools";
import { buildChildEnvironment, resolveCliPath, resolveNodePath } from "./cliPath";
import { buildModelOptions, toSessionChoice } from "./models";
import { SdkBridge } from "./SdkBridge";
import { errorCode, Logger } from "./logger";
import { classifyError, failure, pathFailure, safeVersion, serializeError, type CopilotError } from "./errors";
import type { SdkSessionOptions } from "./sdkProtocol";

type Decision = "once" | "session" | "deny";
const DENIED: PermissionRequestResult = { kind: "denied-interactively-by-user" };
const APPROVED: PermissionRequestResult = { kind: "approved" };

/** Tool names that are internal bookkeeping and add noise to the transcript. */
const HIDDEN_TOOLS = new Set(["report_intent"]);

export class TimeoutError extends Error {
  constructor(message: string, readonly seconds: number) { super(message); }
}

class PathFailure extends Error {
  constructor(readonly problem: CopilotError) { super(problem.message); }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new TimeoutError(`${what} timed out after ${Math.round(ms / 1000)}s.`, Math.round(ms / 1000))), ms);
  });
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timer));
}

function stringify(value: unknown, max = 4000): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return text.length > max ? `${text.slice(0, max)}\n…` : text;
}

/** Owns the SDK process and the chat session for one Obsidian window. */
export class CopilotService {
  private client?: SdkBridge;
  private session?: string;
  private sessionPromise?: Promise<string>;
  private contextReset?: "resume-failed" | "model-unavailable";
  private sessionRefresh?: "resume" | "fresh";
  private connectPromise?: Promise<void>;
  private reconnectPromise?: Promise<void>;
  private newChatPromise?: Promise<void>;
  private turnId = 0;
  private acceptingEvents = false;
  private releaseSend?: () => void;
  private stallTimer?: number;
  private lastFailureKind?: "api" | "transport";
  private lastPrompt?: { text: string; notePath?: string };
  private invalidModel?: string;
  private pendingPermissions = new Map<string, { prompt: PermissionPrompt; resolve: (decision: Decision) => void }>();
  private sessionApprovals = new Set<string>();
  /** Streamed text per assistant messageId for the current turn, in arrival order. */
  private segments = new Map<string, string>();
  private disposed = false;

  constructor(
    private readonly app: App,
    readonly store: ChatStore,
    private readonly getSettings: () => CopilotVaultSettings,
    private readonly logger = new Logger(() => getSettings().logLevel),
    private readonly saveDefaultModel?: () => Promise<void>,
  ) {}

  get vaultPath(): string | undefined {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : undefined;
  }

  private get timeoutMs(): number {
    const seconds = this.getSettings().connectTimeoutSeconds;
    return (Number.isFinite(seconds) ? Math.min(120, Math.max(10, seconds)) : 45) * 1000;
  }

  /** Start the CLI and load the model catalog. Never creates a session, so the UI is usable quickly. */
  connect(): Promise<void> {
    return this.reconnectPromise ?? (this.client && this.store.getState().connection === "error"
      ? this.reconnect() : this.startConnection());
  }

  private startConnection(): Promise<void> {
    if (this.disposed || this.store.getState().connection === "ready") return Promise.resolve();
    if (this.connectPromise) return this.connectPromise;
    const connecting = this.doConnect().catch((error) => {
      if (this.connectPromise !== connecting || this.disposed) return;
      this.setConnectionError(error instanceof PathFailure ? error.problem : classifyError(
        error instanceof TimeoutError ? failure("timeout", { seconds: error.seconds }) : error, "connection",
      ));
    }).finally(() => {
      if (this.connectPromise === connecting) this.connectPromise = undefined;
    });
    this.connectPromise = connecting;
    return connecting;
  }

  private async doConnect(): Promise<void> {
    this.store.setState({ connection: "starting", connectionError: undefined, cliVersion: undefined, nodeVersion: undefined, login: undefined, models: [] });
    const settings = this.getSettings();
    const cli = resolveCliPath(settings.cliPath);
    if ("problem" in cli) throw new PathFailure(pathFailure(cli, "cli"));
    const node = resolveNodePath(settings.nodePath);
    if ("problem" in node) throw new PathFailure(pathFailure(node, "node"));
    const cliPath = cli.path;
    const tools = new Map(createVaultTools(this.app).map(({ name, handler }) => [name, handler]));
    const env = buildChildEnvironment(process.env, cliPath, node.path);
    this.logger.log("debug", "connection.start", { nodeOverride: !!settings.nodePath, cliOverride: !!settings.cliPath });
    const client: SdkBridge = new SdkBridge(node.path, env, {
      permission: (request) => this.client === client && this.acceptingEvents
        ? this.onPermission(request) : Promise.resolve(DENIED),
      event: (sessionId, event) => {
        if (this.client === client && this.session === sessionId && this.acceptingEvents) this.onEvent(event);
      },
      tool: async (name, args) => {
        const handler = tools.get(name);
        if (this.client !== client || !this.acceptingEvents || !handler) throw new Error("Vault tool is unavailable.");
        return handler(args);
      },
      failed: (error) => {
        if (this.client !== client || this.store.getState().connection === "starting") return;
        this.loseConnection(client, error);
      },
      disconnected: () => this.loseConnection(client, failure("cli-exited")),
    }, this.logger);
    this.client = client;
    try {
      const { version, authenticated, login, catalog } = await withTimeout(
        client.call("connect", { cliPath, workingDirectory: this.vaultPath }), this.timeoutMs, "Connecting to the Copilot CLI",
      );
      if (this.disposed || this.client !== client) return;
      this.store.setState({ cliVersion: safeVersion(version), nodeVersion: client.nodeVersion });
      if (!authenticated) throw failure("not-signed-in");
      this.store.setState({
        connection: "ready",
        login,
        models: buildModelOptions(catalog),
      });
      this.logger.log("info", "connection.ready", { desktop: Boolean(process.versions.electron), modelCount: this.store.getState().models.length });
    } catch (err) {
      if (this.client !== client) return;
      const failure = serializeError(err);
      this.store.setState({ nodeVersion: client.nodeVersion, cliVersion: failure.info.cliVersion ?? this.store.getState().cliVersion });
      await this.stopClient(client);
      if (this.client === client) {
        this.client = undefined;
        // The SDK's stdio close can win the race against the CLI's exit error and its stderr.
        if (failure.info.phase === "handshake") failure.info.hint ??= client.startupHint;
        throw err instanceof TimeoutError ? err : failure;
      }
    }
  }

  reconnect(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    return this.reconnectPromise ??= this.shutdown().then(() => this.startConnection()).finally(() => {
      this.reconnectPromise = undefined;
    });
  }

  private systemMessage(): string {
    const settings = this.getSettings();
    const lines = [
      "You are GitHub Copilot running inside Obsidian as the user's note-taking assistant.",
      "Prefer the vault_* tools for reading, searching and editing notes; they go through Obsidian's API and keep links and caches consistent.",
      "Refer to notes with vault-relative paths and use Obsidian [[wikilinks]] when linking notes in your answers.",
      `Never modify files inside the "${this.app.vault.configDir}" folder.`,
    ];
    if (settings.customInstructions.trim()) lines.push("", settings.customInstructions.trim());
    return lines.join("\n");
  }

  private sessionOptions(): SdkSessionOptions {
    const settings = this.getSettings();
    const choice = toSessionChoice(settings.model === this.invalidModel ? "" : settings.model);
    return {
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.fusionTier ? { fusionTier: choice.fusionTier } : {}),
      workingDirectory: this.vaultPath,
      enableConfigDiscovery: settings.loadUserConfig,
      systemMessage: { mode: "append" as const, content: this.systemMessage() },
    };
  }

  private async getSession(): Promise<string> {
    await this.connect();
    const client = this.client;
    if (!client) throw failure("cli-exited");
    if (this.session && !this.sessionRefresh) return this.session;
    if (this.sessionPromise) return this.sessionPromise;

    const opening = (async () => {
      const tools = createVaultTools(this.app).map(({ name, description, parameters, skipPermission, title }) =>
        ({ name, description, parameters, skipPermission, title }));
      do {
        const previous = this.session;
        const refresh = this.sessionRefresh;
        this.session = undefined;
        this.sessionRefresh = undefined;
        const model = this.getSettings().model;
        const options = this.sessionOptions();
        let session: string | undefined;
        if (previous && refresh) {
          try {
            await withTimeout(client.call("close", previous), this.timeoutMs, "Closing the old session");
          } catch (error) {
            if (error instanceof TimeoutError || client !== this.client) throw error;
            this.logger.log("warn", "session.close-failed", { code: errorCode(error) });
          }
          if (refresh === "resume") {
            try {
              session = await withTimeout(client.call("open", options, tools, previous), this.timeoutMs, "Reopening the chat");
            } catch (error) {
              this.contextReset ??= "resume-failed";
              if (error instanceof TimeoutError || client !== this.client || this.classifyTurn(error).kind !== "unknown") throw error;
              this.logger.log("warn", "session.resume-failed", { code: errorCode(error) });
            }
          }
        }
        if (!session) {
          this.sessionApprovals.clear();
          session = await withTimeout(client.call("open", options, tools), this.timeoutMs, "Opening a Copilot session");
        }
        if (this.client !== client) throw new Error("Copilot disconnected while opening a session.");
        this.session = session;
        if (this.getSettings().model !== model) this.sessionRefresh ??= "resume";
      } while (this.sessionRefresh && !this.newChatPromise);
      if (this.contextReset) {
        const reason = this.contextReset === "resume-failed"
          ? "Copilot could not resume the previous session." : "The previous model is unavailable.";
        chatActions.addMessage(this.store, { role: "notice", content: `${reason} A new conversation started with fresh context.` });
        this.contextReset = undefined;
      }
      return this.session;
    })().finally(() => {
      if (this.sessionPromise === opening) this.sessionPromise = undefined;
    });
    this.sessionPromise = opening;
    return opening;
  }

  send(prompt: string, opts: { includeActiveNote?: boolean } = {}): Promise<boolean> {
    const notePath = opts.includeActiveNote ? this.app.workspace.getActiveFile()?.path : undefined;
    return this.sendTurn(prompt.trim(), notePath);
  }

  private async sendTurn(text: string, notePath?: string, retry = false): Promise<boolean> {
    const { busy } = this.store.getState();
    if (!text || busy || this.newChatPromise || this.disposed) return false;
    if (this.store.getState().connectionError?.kind === "cli-exited") {
      await this.reconnect();
      if (this.store.getState().connection !== "ready") return false;
    }
    const { connection, busy: alreadySending } = this.store.getState();
    if (alreadySending || this.disposed || this.newChatPromise) return false;
    if (connection !== "ready") {
      chatActions.addMessage(this.store, { role: "notice", content: "Wait for the Copilot CLI to connect before sending a message." });
      return false;
    }
    if (!retry) chatActions.addMessage(this.store, { role: "user", content: text });
    this.store.setState({ busy: true, retryMessageId: undefined });
    this.segments.clear();
    this.lastFailureKind = undefined;
    this.lastPrompt = { text, notePath };
    const turn = ++this.turnId;

    const full = notePath ? `${text}\n\n(The user is currently viewing the note "${notePath}". Read it with vault_read_note if relevant.)` : text;

    try {
      chatActions.updateMessage(this.store, chatActions.currentAssistant(this.store).id, () => ({ status: "Connecting…" }));
      const session = await this.getSession();
      if (turn !== this.turnId) return true;
      chatActions.updateMessage(this.store, chatActions.currentAssistant(this.store).id, () => ({ status: "Thinking…" }));
      if (!this.client) throw new Error("Copilot disconnected before sending.");
      this.acceptingEvents = true;
      this.refreshWatchdog();
      // Some runtimes can emit work or request approval before acknowledging submission.
      const ended = new Promise<void>((resolve) => { this.releaseSend = resolve; });
      await Promise.race([this.client.call("send", session, full), ended]);
    } catch (err) {
      if (turn !== this.turnId) return true;
      if (!this.store.getState().busy) return true;
      if (this.client && serializeError(err).info.connection) {
        this.loseConnection(this.client, err);
      } else {
        this.failTurn(this.classifyTurn(err));
        if (err instanceof TimeoutError) await this.reconnect();
      }
    }
    return true;
  }

  async retry(messageId?: string): Promise<void> {
    const retryId = this.store.getState().retryMessageId;
    if (retryId && (!messageId || retryId === messageId) && this.lastPrompt) {
      await this.sendTurn(this.lastPrompt.text, this.lastPrompt.notePath, true);
    }
  }

  private classifyTurn(error: unknown): CopilotError {
    return classifyError(error instanceof TimeoutError ? failure("timeout", { seconds: error.seconds }) : error,
      "turn", this.lastFailureKind === "transport");
  }

  private logFailure(error: CopilotError): void {
    const level = error.kind === "network" || error.kind === "rate-limited" ? "info"
      : error.kind === "unknown" || error.kind === "cli-exited" || error.kind === "host-exited" ? "error" : "warn";
    this.logger.log(level, `error.${error.scope}`, { kind: error.kind, ...error.facts });
  }

  private setConnectionError(error: CopilotError): void {
    this.logFailure(error);
    this.store.setState({ connection: "error", connectionError: error });
  }

  private loseConnection(client: SdkBridge, cause: unknown): void {
    if (this.client !== client) return;
    const state = this.store.getState();
    if (state.connection === "starting" || state.connectionError?.kind === "cli-exited" ||
      state.connectionError?.kind === "host-exited") return;
    const error = classifyError(cause, state.busy ? "turn" : "connection");
    if (state.busy) this.failTurn(error);
    else this.setConnectionError(error);
    this.invalidateSession();
    void client.terminate();
  }

  private failTurn(error: CopilotError): void {
    this.logFailure(error);
    const mayRetry = this.store.getState().busy && error.actions.includes("retry");
    this.endTurn(error);
    this.markSessionStale();
    if (["not-signed-in", "no-access", "cli-exited", "host-exited"].includes(error.kind)) {
      this.store.setState({ connection: "error", connectionError: error });
    }
    if (error.kind === "model-unavailable") {
      // Resuming a session can restore its removed model even when no model override is passed.
      if (this.session) {
        this.sessionRefresh = "fresh";
        this.contextReset = "model-unavailable";
      }
      this.invalidModel = this.getSettings().model;
      this.store.setState({ model: "" });
      void this.saveDefaultModel?.().catch(() => {
        const error = this.classifyTurn(new Error());
        this.logFailure(error);
        chatActions.addMessage(this.store, { role: "notice", content: "Could not save the default model. Check Settings.", error });
      });
    }
    const message = chatActions.addMessage(this.store, { role: "error", content: error.message, error });
    if (mayRetry) this.store.setState({ retryMessageId: message.id });
  }

  private refreshWatchdog(): void {
    this.clearWatchdog();
    if (!this.acceptingEvents || this.pendingPermissions.size) return;
    const delay = Math.max(120_000, this.timeoutMs * 3);
    this.stallTimer = window.setTimeout(() => {
      const stalled = classifyError(failure("stalled", { seconds: delay / 1000 }), "turn");
      this.logFailure(stalled);
      this.store.setState({ stalled });
    }, delay);
  }

  private clearWatchdog(): void {
    window.clearTimeout(this.stallTimer);
    this.stallTimer = undefined;
    if (this.store.getState().stalled) this.store.setState({ stalled: undefined });
  }

  private clearPermissions(): void {
    for (const { resolve } of this.pendingPermissions.values()) resolve("deny");
    this.pendingPermissions.clear();
  }

  async stop(): Promise<void> {
    const turn = ++this.turnId;
    const wasSending = this.acceptingEvents;
    this.acceptingEvents = false;
    this.clearPermissions();
    try {
      if (wasSending && this.session && this.client) {
        await withTimeout(this.client.call("abort", this.session), 5000, "Stopping the response");
      }
    } catch (error) {
      if (turn !== this.turnId) return;
      if (this.store.getState().busy) this.failTurn(this.classifyTurn(error));
      await this.reconnect();
    } finally {
      if (turn === this.turnId) {
        if (wasSending) this.markSessionStale();
        this.endTurn(this.store.getState().stalled);
      }
    }
  }

  newChat(): Promise<void> {
    return this.newChatPromise ??= this.clearChat().finally(() => {
      this.newChatPromise = undefined;
    });
  }

  private async clearChat(): Promise<void> {
    await this.stop();
    if (this.sessionPromise) {
      try {
        await this.sessionPromise;
      } catch (error) {
        this.logger.log("warn", "session.open-cancelled", { code: errorCode(error) });
        if (error instanceof TimeoutError) await this.reconnect();
      }
    }
    const old = this.session;
    this.session = undefined;
    this.sessionRefresh = undefined;
    this.sessionApprovals.clear();
    this.lastPrompt = undefined;
    this.contextReset = undefined;
    this.store.setState({ messages: [], retryMessageId: undefined });
    if (old && this.client) {
      try {
        await withTimeout(this.client.call("close", old), 5000, "Closing the chat");
      } catch (error) {
        this.logger.log("warn", "session.close-failed", { code: errorCode(error) });
        await this.reconnect();
      }
    }
  }

  /** Apply a model selection. Fusion changes and in-flight turns defer the switch to a reopen. */
  async setModel(value: string): Promise<void> {
    const { model, busy } = this.store.getState();
    this.invalidModel = undefined;
    this.store.setState({ model: value });
    const session = this.session;
    if (!session) return;
    const choice = toSessionChoice(value);
    try {
      if (!choice.model || busy || toSessionChoice(model).fusionTier !== choice.fusionTier) {
        this.sessionRefresh ??= "resume";
      } else {
        await this.client?.call("model", session, choice.model, choice.fusionTier);
      }
    } catch (err) {
      if (serializeError(err).info.connection && this.client) {
        this.loseConnection(this.client, err);
        return;
      }
      const error = classifyError(err, "turn");
      if (error.kind === "model-unavailable") this.failTurn(error);
      else {
        this.markSessionStale();
        this.logFailure(error);
        chatActions.addMessage(this.store, { role: "notice", content: error.message, error });
      }
    }
  }

  /** Settings changes reopen the session (keeping history) on the next message. */
  markSessionStale(): void {
    if (this.session) this.sessionRefresh ??= "resume";
  }

  resolvePermission(id: string, decision: Decision): void {
    const pending = this.pendingPermissions.get(id);
    if (!pending || this.store.getState().permission?.id !== id) return;
    this.pendingPermissions.delete(id);
    this.showNextPermission();
    this.refreshWatchdog();
    pending.resolve(decision);
  }

  private showNextPermission(): void {
    this.store.setState({ permission: this.pendingPermissions.values().next().value?.prompt });
  }

  private describePermission(req: PermissionRequest): Pick<PermissionPrompt, "title" | "detail" | "sessionKey"> | undefined {
    switch (req.kind) {
      case "shell":
        return { title: "Run a shell command", detail: req.fullCommandText };
      case "write":
        return { title: `Edit file ${req.fileName}`, detail: req.diff || req.intention };
      case "read":
        return { title: `Read ${req.path}`, detail: req.intention };
      case "url":
        return { title: `Fetch ${req.url}`, detail: req.intention };
      case "mcp":
        return {
          title: `Use ${req.toolTitle || req.toolName} (${req.serverDisplayName || req.serverName})`,
          detail: stringify(req.args, 1500),
        };
      case "custom-tool":
        if (WRITE_TOOL_NAMES.some((name) => name === req.toolName)) {
          const args = req.args;
          const targetedEdit = typeof args === "object" && args !== null &&
            "find" in args && typeof args.find === "string" && args.find.length > 0 &&
            "replace" in args && typeof args.replace === "string" &&
            (!("content" in args) || args.content === undefined);
          const fullReplacement = req.toolName === "vault_edit_note" && !targetedEdit;
          return {
            title: fullReplacement ? "Replace entire note" : humanizeTool(req.toolName),
            detail: stringify(args, 1500),
            sessionKey: fullReplacement ? undefined : `tool:${req.toolName}`,
          };
        }
        return undefined;
      default:
        return undefined;
    }
  }

  private async onPermission(req: PermissionRequest): Promise<PermissionRequestResult> {
    // Extensions and other unsupported capabilities fail closed instead of blocking the turn.
    const info = this.describePermission(req);
    if (!info) return DENIED;
    const managed = "managedApprovalRequired" in req && req.managedApprovalRequired;
    if (managed) info.sessionKey = undefined;
    if ("requestSandboxBypass" in req && req.requestSandboxBypass) {
      return DENIED;
    }
    if (req.kind === "custom-tool" && info.sessionKey &&
      this.getSettings().allowNoteEditsWithoutApproval === true) return APPROVED;
    if (info.sessionKey && this.sessionApprovals.has(info.sessionKey)) return APPROVED;

    const id = newId("perm");
    const decision = await new Promise<Decision>((resolve) => {
      this.pendingPermissions.set(id, { prompt: { id, kind: req.kind, ...info }, resolve });
      this.showNextPermission();
      this.refreshWatchdog();
    });
    if (decision === "deny") return DENIED;
    if (decision === "session" && info.sessionKey) this.sessionApprovals.add(info.sessionKey);
    return APPROVED;
  }

  private renderSegments(): string {
    return [...this.segments.values()].filter((s) => s.trim()).join("\n\n");
  }

  /** Map SDK session events onto the chat store. Exposed for tests. */
  onEvent(event: SessionEvent): void {
    this.refreshWatchdog();
    const fusion: unknown = event.data && "fusion" in event.data ? event.data.fusion : undefined;
    if (fusion && typeof fusion === "object" && "conversationScope" in fusion && fusion.conversationScope === "review") return;
    const msgId = () => chatActions.currentAssistant(this.store).id;

    switch (event.type) {
      case "assistant.message_delta": {
        const { data } = event;
        const key = data.messageId ?? "_";
        this.segments.set(key, (this.segments.get(key) ?? "") + (data.deltaContent ?? ""));
        const content = this.renderSegments();
        chatActions.updateMessage(this.store, msgId(), () => ({ content, status: undefined }));
        break;
      }
      case "assistant.message": {
        const { data } = event;
        if (typeof data.content === "string" && data.content) this.segments.set(data.messageId ?? "_", data.content);
        const content = this.renderSegments();
        chatActions.updateMessage(this.store, msgId(), (m) => ({ content: content || m.content, model: data.model ?? m.model }));
        break;
      }
      case "session.auto_mode_resolved":
        if (event.data.chosenModel) chatActions.updateMessage(this.store, msgId(), () => ({ model: event.data.chosenModel }));
        break;
      case "assistant.reasoning_delta":
        chatActions.appendReasoning(this.store, event.data.deltaContent ?? "");
        break;
      case "assistant.intent":
        if (event.data.intent) chatActions.updateMessage(this.store, msgId(), () => ({ status: `${event.data.intent}…` }));
        break;
      case "assistant.fusion_phase_started": {
        const { data } = event;
        chatActions.updateMessage(this.store, msgId(), () => ({
          status: `Fusion · ${data.phaseKind ?? data.role ?? "working"}${data.model ? ` · ${data.model}` : ""}`,
        }));
        break;
      }
      case "tool.execution_start": {
        const { data } = event;
        if (HIDDEN_TOOLS.has(data.toolName)) break;
        chatActions.startTool(this.store, { id: data.toolCallId, name: data.mcpToolName ?? data.toolName, args: data.arguments });
        break;
      }
      case "tool.execution_complete": {
        const { data } = event;
        const failed = data.success === false &&
          this.store.getState().messages.some((message) => message.toolCalls.some((tool) => tool.id === data.toolCallId));
        const error = failed ? classifyError(failure("tool-failed"), "turn") : undefined;
        if (error) this.logFailure(error);
        chatActions.completeTool(
          this.store,
          data.toolCallId,
          data.success !== false,
          data.success === false ? data.error?.message?.split(/\r?\n/, 1)[0]?.slice(0, 200) : stringify(data.result?.content),
          error,
        );
        break;
      }
      case "model.call_failure":
        if (!event.agentId) this.lastFailureKind = event.data.failureKind;
        break;
      case "session.info":
        if (!event.agentId && event.data.infoType === "model_retry") {
          chatActions.updateMessage(this.store, msgId(), () => ({ status: "Retrying… (connection problem)" }));
        }
        break;
      case "session.error": {
        const error = classifyError({ message: event.data.message, data: event.data }, "turn",
          !event.agentId && this.lastFailureKind === "transport");
        if (event.agentId) {
          const notice = error.kind === "model-unavailable"
            ? { ...error, message: "The requested model is unavailable." } : error;
          this.logFailure(notice);
          chatActions.addMessage(this.store, { role: "notice", content: `Sub-agent: ${notice.message}`,
            error: { ...notice, actions: notice.actions.filter((action) => action === "open-docs" || action === "report-bug" || action === "copy-diagnostics") } });
        } else {
          this.failTurn(error);
        }
        break;
      }
      case "session.idle":
        if (!event.agentId) {
          this.logger.log("debug", "turn.idle");
          if (event.data?.aborted) this.failTurn(this.classifyTurn(new Error()));
          else this.endTurn();
        }
        break;
    }
  }

  private endTurn(error?: CopilotError): void {
    this.releaseSend?.();
    this.releaseSend = undefined;
    this.acceptingEvents = false;
    this.clearWatchdog();
    this.clearPermissions();
    chatActions.endTurn(this.store, error);
  }

  private invalidateSession(): void {
    this.turnId++;
    this.session = undefined;
    this.sessionPromise = undefined;
    this.sessionRefresh = undefined;
    this.sessionApprovals.clear();
    this.endTurn(this.store.getState().stalled);
  }

  private async shutdown(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    this.connectPromise = undefined;
    this.invalidateSession();
    this.store.setState({ connection: "idle", connectionError: undefined, cliVersion: undefined, nodeVersion: undefined, login: undefined, models: [] });
    if (client) await this.stopClient(client);
  }

  private async stopClient(client: SdkBridge): Promise<void> {
    try {
      if (client.canStop) await withTimeout(client.call("stop"), 5000, "Stopping the CLI");
    } catch (error) {
      this.logger.log("warn", "host.stop-failed", { code: errorCode(error), timeout: error instanceof TimeoutError });
    } finally {
      await client.terminate();
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.shutdown();
    await this.reconnectPromise;
  }
}

export function humanizeTool(name: string): string {
  const map: Record<string, string> = {
    vault_create_note: "Create a note",
    vault_edit_note: "Edit a note",
    vault_append_note: "Append to a note",
  };
  return map[name] ?? `Run ${name}`;
}
