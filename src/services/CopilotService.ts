import { FileSystemAdapter, type App } from "obsidian";
import type { PermissionRequest, PermissionRequestResult, SessionEvent } from "@microsoft/copilot-sdk";
import { chatActions, newId, type ChatStore, type PermissionPrompt } from "../store/chatStore";
import type { CopilotVaultSettings } from "../types/settings";
import { buildModelOptions, toSessionChoice } from "./models";
import { decidePermission } from "./permissionPolicy";
import { reduceEvent } from "./sessionEvents";
import { errorCode, Logger } from "./logger";
import { classifyError, failure, safeVersion, serializeError, type CopilotError } from "./errors";
import { sessionOptions } from "./sessionOptions";

import { PathFailure, prepareConnection, resolveDependencies, TimeoutError, withTimeout, type Bridge, type CopilotDependencies } from "./copilotConnection";
export { humanizeTool } from "./permissionPolicy";
export { TimeoutError, withTimeout, type CopilotDependencies } from "./copilotConnection";

type Decision = "once" | "session" | "deny";
const DENIED: PermissionRequestResult = { kind: "reject" };
const APPROVED: PermissionRequestResult = { kind: "approved" };

/** Owns the SDK process and the chat session for one Obsidian window. */
export class CopilotService {
  private client?: Bridge;
  private readonly deps: CopilotDependencies;
  private session?: string;
  private sessionAgentMode = false;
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
  private queuedFollowUps: { id: string; text: string; notePath?: string }[] = [];
  private invalidModel?: string;
  private pendingPermissions = new Map<string, { prompt: PermissionPrompt; resolve: (decision: Decision) => void }>();
  private sessionApprovals = new Set<string>();
  /** Streamed text per assistant messageId for the current turn, in arrival order. */
  private segments: ReadonlyMap<string, string> = new Map();
  private disposed = false;

  constructor(
    private readonly app: App,
    readonly store: ChatStore,
    private readonly getSettings: () => CopilotVaultSettings,
    private readonly logger = new Logger(() => getSettings().logLevel),
    deps: Partial<CopilotDependencies> = {},
  ) {
    this.deps = resolveDependencies(deps);
  }

  private withTimeout<T>(promise: Promise<T>, delay: number, description: string): Promise<T> {
    return withTimeout(promise, delay, description, this.deps);
  }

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
    const { cliPath, nodePath, tools, env } = prepareConnection(this.app, settings, this.deps);
    this.logger.log("debug", "connection.start", { nodeOverride: !!settings.nodePath, cliOverride: !!settings.cliPath });
    const client: Bridge = this.deps.createBridge(nodePath, env, {
      permission: (request) => this.client === client && this.acceptingEvents
        ? this.onPermission(request) : Promise.resolve(DENIED),
      event: (sessionId, event) => {
        if (this.client === client && this.session === sessionId && this.acceptingEvents) this.onEvent(event);
      },
      models: (options) => {
        if (this.client === client && this.getSettings().agentMode) this.store.setState({ models: options });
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
      const { version, authenticated, login, catalog } = await this.withTimeout(
        client.call("connect", { cliPath, workingDirectory: this.vaultPath, managedConnectors: settings.managedConnectors && !settings.agentMode }), this.timeoutMs, "Connecting to the Copilot CLI",
      );
      if (this.disposed || this.client !== client) return;
      this.store.setState({ cliVersion: safeVersion(version), nodeVersion: client.nodeVersion });
      if (!authenticated) throw failure("not-signed-in");
      this.store.setState({
        connection: "ready",
        login,
        models: settings.agentMode ? [] : buildModelOptions(catalog),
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

  async connectorDiagnostics() {
    const client = this.client;
    if (!client || this.store.getState().connection !== "ready") throw new Error("Copilot is not connected.");
    const result = await this.withTimeout(
      client.call("connectorDiagnostics", this.session), this.timeoutMs, "Checking MCP and connectors",
    );
    if (client !== this.client) throw new Error("Copilot disconnected while checking cloud connectors.");
    this.logger.log("debug", "connectors.diagnostics", {
      authType: result.authType, discovery: result.discovery, accountCount: result.accountCount,
      matchingAccounts: result.matchingAccounts, catalog: result.catalog, connectedCount: result.connectedCount,
      session: result.session, sessionStatus: result.sessionStatus,
      sessionMcpToolsAllowed: result.sessionMcpToolsAllowed, sessionAccount: result.sessionAccount,
      runtimeServers: result.runtimeServers,
      mcpStatus: result.mcpStatus,
      mcpConnected: result.mcpServerStates?.connected,
      mcpFailed: result.mcpServerStates?.failed,
      mcpNeedsAuth: result.mcpServerStates?.["needs-auth"],
    });
    return result;
  }

  async mcpSignInServers() {
    const { client, session, turnId } = this;
    const ensureCurrent = () => {
      const settings = this.getSettings();
      if (client !== this.client || session !== this.session || turnId !== this.turnId ||
          this.sessionRefresh || this.store.getState().busy || !settings.loadUserConfig ||
          settings.agentMode || this.sessionAgentMode) throw new Error("MCP sign-in unavailable.");
    };
    if (!client || !session) throw new Error("Open a Vault chat first.");
    ensureCurrent();
    const names = await this.withTimeout(client.call("mcpSignInServers", session), this.timeoutMs, "Checking MCP servers");
    ensureCurrent();
    return names.map((name) => ({
      name,
      start: async () => {
        ensureCurrent();
        const url = await this.withTimeout(client.call("mcpLogin", session, name), this.timeoutMs, "Starting MCP sign-in");
        ensureCurrent();
        if (!url) return null;
        return {
          origin: new URL(url).origin,
          open: (ownerWindow: Window) => {
            ensureCurrent();
            ownerWindow.open(url, "_blank", "noopener,noreferrer");
          },
        };
      },
    }));
  }

  private async getSession(): Promise<string> {
    await this.connect();
    const client = this.client;
    if (!client) throw failure("cli-exited");
    if (this.session && !this.sessionRefresh) return this.session;
    if (this.sessionPromise) return this.sessionPromise;

    const opening = (async () => {
      const tools = this.deps.createTools(this.app).map(({ name, description, parameters, skipPermission, title }) =>
        ({ name, description, parameters, skipPermission, title }));
      do {
        const previous = this.session;
        const refresh = this.sessionRefresh;
        this.session = undefined;
        this.sessionRefresh = undefined;
        const model = this.getSettings().model;
        const options = sessionOptions(this.getSettings(), this.app.vault.configDir, this.vaultPath, this.invalidModel);
        let session: string | undefined;
        if (previous && refresh) {
          try {
            await this.withTimeout(client.call("close", previous), this.timeoutMs, "Closing the old session");
          } catch (error) {
            if (error instanceof TimeoutError || client !== this.client) throw error;
            this.logger.log("warn", "session.close-failed", { code: errorCode(error) });
          }
          if (refresh === "resume") {
            try {
              session = await this.withTimeout(client.call("open", options, tools, previous), this.timeoutMs, "Reopening the chat");
            } catch (error) {
              this.contextReset ??= "resume-failed";
              if (error instanceof TimeoutError || client !== this.client || this.classifyTurn(error).kind !== "unknown") throw error;
              this.logger.log("warn", "session.resume-failed", { code: errorCode(error) });
            }
          }
        }
        if (!session) {
          this.sessionApprovals.clear();
          session = await this.withTimeout(client.call("open", options, tools), this.timeoutMs, "Opening a Copilot session");
        }
        if (this.client !== client) throw new Error("Copilot disconnected while opening a session.");
        this.session = session;
        this.sessionAgentMode = !!options.agentMode;
        if (options.managedConnectors && !options.agentMode) {
          const result = await this.withTimeout(
            client.call("connectorInitialization", session), this.timeoutMs, "Checking cloud connectors",
          );
          if (this.client !== client) throw new Error("Copilot disconnected while checking cloud connectors.");
          if (result.warning) chatActions.addMessage(this.store, { role: "notice", content: result.warning });
        }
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
    const text = prompt.trim();
    return this.store.getState().busy ? this.sendDuringTurn(text, notePath) : this.sendTurn(text, notePath);
  }

  private async sendDuringTurn(text: string, notePath?: string): Promise<boolean> {
    if (!text || this.disposed || this.newChatPromise || this.store.getState().connection !== "ready") return false;
    const client = this.client;
    const session = this.session;
    if (!client || !session || !this.acceptingEvents || this.sessionAgentMode) {
      const message = chatActions.addMessage(this.store, { role: "user", content: text, delivery: "queued" });
      this.queuedFollowUps.push({ id: message.id, text, notePath });
      return true;
    }
    const message = chatActions.addMessage(this.store, { role: "user", content: text, delivery: "steering" });
    const full = notePath ? `${text}\n\n(The user is currently viewing the note "${notePath}". Read it with vault_read_note if relevant.)` : text;
    try {
      await client.call("send", session, full, "immediate");
      return true;
    } catch (error) {
      chatActions.updateMessage(this.store, message.id, () => ({ delivery: "not-sent" }));
      const problem = this.classifyTurn(error);
      this.logFailure(problem);
      chatActions.addMessage(this.store, { role: "notice", content: `Could not send steering: ${problem.message}`, error: problem });
      return false;
    }
  }

  private cancelQueuedFollowUps(): void {
    for (const message of this.queuedFollowUps.splice(0)) {
      chatActions.updateMessage(this.store, message.id, () => ({ delivery: "not-sent" }));
    }
  }

  private sendNextFollowUp(): void {
    const next = this.queuedFollowUps.shift();
    if (!next) return;
    chatActions.updateMessage(this.store, next.id, () => ({ delivery: "sent" }));
    void this.sendTurn(next.text, next.notePath, true).then((sent) => {
      if (!sent) {
        chatActions.updateMessage(this.store, next.id, () => ({ delivery: "not-sent" }));
        this.cancelQueuedFollowUps();
      }
    });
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
    this.segments = new Map();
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
    const result = classifyError(error instanceof TimeoutError ? failure("timeout", { seconds: error.seconds }) : error,
      "turn", this.lastFailureKind === "transport");
    const detail = serializeError(error);
    if (this.getSettings().agentMode && result.kind === "unknown" && detail.info.phase === "open" && detail.message) {
      result.message = `ACP could not open the chat: ${detail.message.replace(/\p{Cc}/gu, " ").slice(0, 1000)}`;
    }
    return result;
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

  private loseConnection(client: Bridge, cause: unknown): void {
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
    this.cancelQueuedFollowUps();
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
      void this.deps.saveDefaultModel?.().catch(() => {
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
    this.stallTimer = this.deps.setTimeout(() => {
      const stalled = classifyError(failure("stalled", { seconds: delay / 1000 }), "turn");
      this.logFailure(stalled);
      this.store.setState({ stalled });
    }, delay);
  }

  private clearWatchdog(): void {
    this.deps.clearTimeout(this.stallTimer);
    this.stallTimer = undefined;
    if (this.store.getState().stalled) this.store.setState({ stalled: undefined });
  }

  private clearPermissions(): void {
    for (const { resolve } of this.pendingPermissions.values()) resolve("deny");
    this.pendingPermissions.clear();
  }

  async stop(): Promise<void> {
    this.cancelQueuedFollowUps();
    const turn = ++this.turnId;
    const wasSending = this.acceptingEvents;
    this.acceptingEvents = false;
    this.clearPermissions();
    try {
      if (wasSending && this.session && this.client) {
        await this.withTimeout(this.client.call("abort", this.session), 5000, "Stopping the response");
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
        await this.withTimeout(this.client.call("close", old), 5000, "Closing the chat");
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

  private async onPermission(req: PermissionRequest): Promise<PermissionRequestResult> {
    const result = decidePermission(req, {
      allowNoteEdits: this.getSettings().allowNoteEditsWithoutApproval,
      sessionApprovals: this.sessionApprovals,
    });
    if (result === "deny") return DENIED;
    if (result === "approve") return APPROVED;
    const { prompt: info } = result;

    const id = newId("perm", this.deps.now());
    const decision = await new Promise<Decision>((resolve) => {
      this.pendingPermissions.set(id, { prompt: { id, kind: req.kind, ...info }, resolve });
      this.showNextPermission();
      this.refreshWatchdog();
    });
    if (decision === "deny") return DENIED;
    if (decision === "session" && info.sessionKey) this.sessionApprovals.add(info.sessionKey);
    return APPROVED;
  }

  /** Apply the SDK event's update and run any associated lifecycle effects. */
  onEvent(event: SessionEvent): void {
    this.refreshWatchdog();
    const update = reduceEvent(this.store.getState().messages, this.segments, event, this.lastFailureKind);
    switch (update?.kind) {
      case "assistant":
        if (update.segments) this.segments = update.segments;
        chatActions.updateMessage(this.store, chatActions.currentAssistant(this.store).id, update.patch);
        break;
      case "start-tool":
        chatActions.startTool(this.store, update.tool);
        break;
      case "complete-tool":
        if (update.error) this.logFailure(update.error);
        chatActions.completeTool(this.store, update.id, update.status, update.result, update.error);
        break;
      case "failure-kind":
        this.lastFailureKind = update.failureKind;
        break;
      case "notice": {
        const { error } = update;
        this.logFailure(error);
        chatActions.addMessage(this.store, { role: "notice", content: `Sub-agent: ${error.message}`,
          error: { ...error, actions: error.actions.filter((action) => action === "open-docs" || action === "report-bug" || action === "copy-diagnostics") } });
        break;
      }
      case "fail":
        this.failTurn(update.error);
        break;
      case "idle":
        this.logger.log("debug", "turn.idle");
        if (update.aborted) this.failTurn(this.classifyTurn(new Error()));
        else {
          this.endTurn();
          this.sendNextFollowUp();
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
    this.cancelQueuedFollowUps();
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

  private async stopClient(client: Bridge): Promise<void> {
    try {
      if (client.canStop) await this.withTimeout(client.call("stop"), 5000, "Stopping the CLI");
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
