import { FileSystemAdapter, type App } from "obsidian";
import type { PermissionRequest, PermissionRequestResult, SessionEvent } from "@microsoft/copilot-sdk";
import { chatActions, newId, type ChatStore, type PermissionPrompt } from "../store/chatStore";
import type { CopilotVaultSettings } from "../types/settings";
import { createVaultTools, WRITE_TOOL_NAMES } from "../tools/vaultTools";
import { buildChildEnvironment, resolveCliPath, resolveNodePath } from "./cliPath";
import { buildModelOptions, toSessionChoice } from "./models";
import { SdkBridge } from "./SdkBridge";
import { errorCode, Logger, startupIssue } from "./logger";
import type { SdkSessionOptions } from "./sdkProtocol";

type Decision = "once" | "session" | "deny";
const DENIED: PermissionRequestResult = { kind: "denied-interactively-by-user" };
const APPROVED: PermissionRequestResult = { kind: "approved" };

/** Tool names that are internal bookkeeping and add noise to the transcript. */
const HIDDEN_TOOLS = new Set(["report_intent"]);

export class TimeoutError extends Error {}

export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new TimeoutError(`${what} timed out after ${Math.round(ms / 1000)}s.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timer));
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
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
  private sessionStale = false;
  private connectPromise?: Promise<void>;
  private reconnectPromise?: Promise<void>;
  private newChatPromise?: Promise<void>;
  private turnId = 0;
  private acceptingEvents = false;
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
    return this.reconnectPromise ?? this.startConnection();
  }

  private startConnection(): Promise<void> {
    if (this.disposed || this.store.getState().connection === "ready") return Promise.resolve();
    if (this.connectPromise) return this.connectPromise;
    const connecting = this.doConnect().catch((error) => {
      if (this.connectPromise !== connecting || this.disposed) return;
      this.logger.log("error", "connection.failed", {
        code: errorCode(error), hint: startupIssue(errorMessage(error)), timeout: error instanceof TimeoutError,
      });
      this.store.setState({ connection: "error", connectionError: errorMessage(error) });
    }).finally(() => {
      if (this.connectPromise === connecting) this.connectPromise = undefined;
    });
    this.connectPromise = connecting;
    return connecting;
  }

  private async doConnect(): Promise<void> {
    this.store.setState({ connection: "starting", connectionError: undefined, cliVersion: undefined, login: undefined, models: [] });
    const settings = this.getSettings();
    const cliPath = resolveCliPath(settings.cliPath);
    if (!cliPath) {
      throw new Error(
        settings.cliPath
          ? `Copilot CLI not found at "${settings.cliPath}". Fix the path in Settings → GitHub Copilot Vault Agent.`
          : "Couldn't find the GitHub Copilot CLI. Install it (https://gh.io/copilot-cli) or set its path in Settings → GitHub Copilot Vault Agent.",
      );
    }

    const nodePath = resolveNodePath(settings.nodePath);
    if (!nodePath) {
      throw new Error("Standalone Node.js was not found. Install Node.js 22.12 or newer or set its full path in Settings → GitHub Copilot Vault Agent → Node.js path.");
    }

    const tools = new Map(createVaultTools(this.app).map(({ name, handler }) => [name, handler]));
    const env = buildChildEnvironment(process.env, cliPath);
    this.logger.log("debug", "connection.start", { nodeOverride: !!settings.nodePath, cliOverride: !!settings.cliPath });
    const client: SdkBridge = new SdkBridge(nodePath, env, {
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
        this.invalidateSession();
        this.client = undefined;
        void client.terminate();
        this.store.setState({ connection: "error", connectionError: error.message });
      },
    }, this.logger);
    this.client = client;
    try {
      const { version, authenticated, login, catalog } = await withTimeout(
        client.call("connect", { cliPath, workingDirectory: this.vaultPath }), this.timeoutMs, "Connecting to the Copilot CLI",
      );
      if (this.disposed || this.client !== client) return;
      if (!authenticated) {
        throw new Error("The Copilot CLI isn't signed in. Run `copilot` in a terminal and use /login, then click Retry.");
      }
      this.store.setState({
        connection: "ready",
        cliVersion: version,
        login,
        models: buildModelOptions(catalog),
      });
      this.logger.log("info", "connection.ready", { desktop: Boolean(process.versions.electron), modelCount: this.store.getState().models.length });
    } catch (err) {
      if (this.client !== client) return;
      this.client = undefined;
      await this.stopClient(client);
      throw err;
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
    const choice = toSessionChoice(settings.model);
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
    if (!client) throw new Error(this.store.getState().connectionError ?? "Copilot is not connected.");
    if (this.session && !this.sessionStale) return this.session;
    if (this.sessionPromise) return this.sessionPromise;

    const previous = this.session;
    const opening = (async () => {
      const options = this.sessionOptions();
      const tools = createVaultTools(this.app).map(({ name, description, parameters, skipPermission, title }) =>
        ({ name, description, parameters, skipPermission, title }));
      let session: string | undefined;
      if (previous && this.sessionStale) {
        // Keep the conversation when only settings/instructions changed.
        await withTimeout(client.call("close", previous), this.timeoutMs, "Closing the old session");
        this.session = undefined;
        try {
          session = await withTimeout(client.call("open", options, tools, previous), this.timeoutMs, "Reopening the chat");
        } catch (error) {
          if (error instanceof TimeoutError || client !== this.client) throw error;
          this.logger.log("warn", "session.resume-failed", { code: errorCode(error) });
          chatActions.addMessage(this.store, { role: "notice", content: "Could not resume the previous session. Copilot will start with fresh context." });
        }
      }
      session ??= await withTimeout(client.call("open", options, tools), this.timeoutMs, "Opening a Copilot session");
      if (this.client !== client) throw new Error("Copilot disconnected while opening a session.");
      this.session = session;
      this.sessionStale = false;
      return session;
    })().finally(() => {
      if (this.sessionPromise === opening) this.sessionPromise = undefined;
    });
    this.sessionPromise = opening;
    return opening;
  }

  async send(prompt: string, opts: { includeActiveNote?: boolean } = {}): Promise<void> {
    const text = prompt.trim();
    const { busy, connection } = this.store.getState();
    if (!text || busy || this.newChatPromise) return;
    if (connection !== "ready") {
      chatActions.addMessage(this.store, { role: "notice", content: "Wait for the Copilot CLI to connect before sending a message." });
      return;
    }
    chatActions.addMessage(this.store, { role: "user", content: text });
    this.store.setState({ busy: true });
    this.segments.clear();
    const turn = ++this.turnId;

    let full = text;
    const active = opts.includeActiveNote ? this.app.workspace.getActiveFile() : null;
    if (active) full = `${text}\n\n(The user is currently viewing the note "${active.path}". Read it with vault_read_note if relevant.)`;

    try {
      chatActions.updateMessage(this.store, chatActions.currentAssistant(this.store).id, () => ({ status: "Connecting…" }));
      const session = await this.getSession();
      if (turn !== this.turnId) return;
      chatActions.updateMessage(this.store, chatActions.currentAssistant(this.store).id, () => ({ status: "Thinking…" }));
      if (!this.client) throw new Error("Copilot disconnected before sending.");
      this.acceptingEvents = true;
      await withTimeout(this.client.call("send", session, full), this.timeoutMs, "Sending the message");
    } catch (err) {
      if (turn !== this.turnId) return;
      this.logger.log("error", "turn.failed", { code: errorCode(err), timeout: err instanceof TimeoutError });
      this.endTurn();
      chatActions.addMessage(this.store, { role: "error", content: errorMessage(err) });
      if (err instanceof TimeoutError) await this.reconnect();
    }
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
      this.logger.log("warn", "turn.abort-failed", { code: errorCode(error) });
      chatActions.addMessage(this.store, { role: "error", content: "Could not stop the response cleanly; reconnecting to Copilot." });
      await this.reconnect();
    } finally {
      if (turn === this.turnId) this.endTurn();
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
    this.sessionStale = false;
    this.sessionApprovals.clear();
    this.store.setState({ messages: [] });
    if (old && this.client) {
      try {
        await withTimeout(this.client.call("close", old), 5000, "Closing the chat");
      } catch (error) {
        this.logger.log("warn", "session.close-failed", { code: errorCode(error) });
        await this.reconnect();
      }
    }
  }

  /** Apply a model/Fusion selection. Live sessions switch in place. */
  async setModel(value: string): Promise<void> {
    this.store.setState({ model: value });
    const session = this.session;
    if (!session) return;
    const choice = toSessionChoice(value);
    try {
      if (!choice.model) {
        this.sessionStale = true;
      } else {
        await this.client?.call("model", session, choice.model, choice.fusionTier);
      }
    } catch (err) {
      this.sessionStale = true;
      chatActions.addMessage(this.store, { role: "notice", content: `Model will switch on your next message (${errorMessage(err)}).` });
    }
  }

  /** Settings changes reopen the session (keeping history) on the next message. */
  markSessionStale(): void {
    if (this.session) this.sessionStale = true;
  }

  resolvePermission(id: string, decision: Decision): void {
    const pending = this.pendingPermissions.get(id);
    if (!pending || this.store.getState().permission?.id !== id) return;
    this.pendingPermissions.delete(id);
    this.showNextPermission();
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
        chatActions.completeTool(
          this.store,
          data.toolCallId,
          data.success !== false,
          stringify(data.success === false ? data.error?.message : data.result?.content),
        );
        break;
      }
      case "session.error":
        this.logger.log("error", "session.runtime-error");
        this.endTurn();
        chatActions.addMessage(this.store, { role: "error", content: event.data.message ?? "Copilot reported an error." });
        break;
      case "session.idle":
        this.logger.log("debug", "turn.idle");
        this.endTurn();
        break;
    }
  }

  private endTurn(): void {
    this.acceptingEvents = false;
    this.clearPermissions();
    chatActions.endTurn(this.store);
  }

  private invalidateSession(): void {
    this.turnId++;
    this.session = undefined;
    this.sessionPromise = undefined;
    this.sessionStale = false;
    this.sessionApprovals.clear();
    this.endTurn();
  }

  private async shutdown(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    this.connectPromise = undefined;
    this.invalidateSession();
    this.store.setState({ connection: "idle", connectionError: undefined, cliVersion: undefined, login: undefined, models: [] });
    if (client) await this.stopClient(client);
  }

  private async stopClient(client: SdkBridge): Promise<void> {
    try {
      await withTimeout(client.call("stop"), 5000, "Stopping the CLI");
    } catch (error) {
      this.logger.log("warn", "host.stop-failed", { code: errorCode(error), timeout: error instanceof TimeoutError });
    } finally {
      await client.terminate();
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.shutdown();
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
