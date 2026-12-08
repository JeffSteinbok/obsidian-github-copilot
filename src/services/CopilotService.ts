import { CopilotClient, RuntimeConnection, type CopilotSession } from "@microsoft/copilot-sdk";
import { FileSystemAdapter, type App } from "obsidian";
import * as path from "path";
import { chatActions, newId, type ChatStore } from "../store/chatStore";
import type { CopilotVaultSettings } from "../types/settings";
import { createVaultTools, READ_TOOL_NAMES } from "../tools/vaultTools";
import { buildChildPath, resolveCliPath } from "./cliPath";
import { buildModelOptions, toSessionChoice, type RawCatalog } from "./models";

type Decision = "once" | "session" | "deny";

/** Tool names that are internal bookkeeping and add noise to the transcript. */
const HIDDEN_TOOLS = new Set(["report_intent"]);

export class TimeoutError extends Error {}

export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`${what} timed out after ${Math.round(ms / 1000)}s.`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function stringify(value: unknown, max = 4000): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return text.length > max ? `${text.slice(0, max)}\n…` : text;
}

/** Owns the Copilot CLI process and the chat session for one Obsidian window. */
export class CopilotService {
  private client?: CopilotClient;
  private session?: CopilotSession;
  private sessionPromise?: Promise<CopilotSession>;
  private sessionStale = false;
  private connectPromise?: Promise<void>;
  private pendingPermissions = new Map<string, (d: Decision) => void>();
  private sessionApprovals = new Set<string>();
  /** Streamed text per assistant messageId for the current turn, in arrival order. */
  private segments = new Map<string, string>();
  private disposed = false;

  constructor(
    private readonly app: App,
    readonly store: ChatStore,
    private readonly getSettings: () => CopilotVaultSettings,
  ) {}

  get vaultPath(): string | undefined {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : undefined;
  }

  private get timeoutMs(): number {
    return Math.max(10, this.getSettings().connectTimeoutSeconds || 45) * 1000;
  }

  /** Start the CLI and load the model catalog. Never creates a session, so the UI is usable quickly. */
  connect(): Promise<void> {
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.doConnect().catch((err) => {
      this.connectPromise = undefined;
      this.store.setState({ connection: "error", connectionError: errorMessage(err) });
    });
    return this.connectPromise;
  }

  private async doConnect(): Promise<void> {
    this.store.setState({ connection: "starting", connectionError: undefined });
    const settings = this.getSettings();
    const cliPath = resolveCliPath(settings.cliPath);
    if (!cliPath) {
      throw new Error(
        settings.cliPath
          ? `Copilot CLI not found at "${settings.cliPath}". Fix the path in Settings → GitHub Copilot Vault.`
          : "Couldn't find the GitHub Copilot CLI. Install it (https://gh.io/copilot-cli) or set its path in Settings → GitHub Copilot Vault.",
      );
    }

    const client = new CopilotClient({
      mode: "coding-agent",
      runtime: RuntimeConnection.forSpawnedStdio({
        path: cliPath,
        workingDirectory: this.vaultPath,
        env: { ...process.env, PATH: buildChildPath(process.env, cliPath) },
      }),
    });
    this.client = client;
    try {
      await withTimeout(client.start(), this.timeoutMs, "Starting the Copilot CLI");
      const [status, auth, catalog] = await Promise.all([
        withTimeout(client.getStatus(), this.timeoutMs, "Reading CLI status"),
        withTimeout(client.getAuthStatus(), this.timeoutMs, "Checking sign-in"),
        withTimeout(client.rpc.models.list({}) as Promise<RawCatalog>, this.timeoutMs, "Loading models"),
      ]);
      if (this.disposed) return;
      if (!auth.isAuthenticated) {
        throw new Error("The Copilot CLI isn't signed in. Run `copilot` in a terminal and use /login, then click Retry.");
      }
      this.store.setState({
        connection: "ready",
        cliVersion: status.version,
        login: auth.login,
        models: buildModelOptions(catalog),
      });
    } catch (err) {
      this.client = undefined;
      void client.forceStop().catch(() => undefined);
      throw err;
    }
  }

  async reconnect(): Promise<void> {
    await this.shutdown();
    this.disposed = false;
    await this.connect();
  }

  private systemMessage(): string {
    const settings = this.getSettings();
    const lines = [
      "You are GitHub Copilot running inside Obsidian as the user's note-taking assistant.",
      `The user's vault is "${this.app.vault.getName()}"${this.vaultPath ? ` at ${this.vaultPath}` : ""}.`,
      "Prefer the vault_* tools for reading, searching and editing notes; they go through Obsidian's API and keep links and caches consistent.",
      "Refer to notes with vault-relative paths and use Obsidian [[wikilinks]] when linking notes in your answers.",
      "Never modify files inside the .obsidian folder.",
    ];
    if (settings.mode === "ask") {
      lines.push("You are in Ask mode: answer questions and explain, but do not create or change notes.");
    }
    if (settings.customInstructions.trim()) lines.push("", settings.customInstructions.trim());
    return lines.join("\n");
  }

  private sessionOptions() {
    const settings = this.getSettings();
    const choice = toSessionChoice(settings.model);
    const tools = createVaultTools(this.app);
    return {
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.fusionTier ? { fusionTier: choice.fusionTier } : {}),
      workingDirectory: this.vaultPath,
      enableConfigDiscovery: settings.loadUserConfig,
      systemMessage: { mode: "append" as const, content: this.systemMessage() },
      tools: {
        definitions: tools,
        ...(settings.mode === "ask" ? { availableTools: [...READ_TOOL_NAMES] } : {}),
      },
      permissions: { onRequest: (request: any) => this.onPermission(request) },
      events: { streaming: true, onEvent: (event: any) => this.onEvent(event) },
    };
  }

  private async getSession(): Promise<CopilotSession> {
    await this.connect();
    const client = this.client;
    if (!client) throw new Error(this.store.getState().connectionError ?? "Copilot is not connected.");
    if (this.session && !this.sessionStale) return this.session;
    if (this.sessionPromise) return this.sessionPromise;

    const previous = this.session;
    this.sessionPromise = (async () => {
      const options = this.sessionOptions();
      let session: CopilotSession | undefined;
      if (previous && this.sessionStale) {
        // Keep the conversation when only mode/instructions changed.
        await previous.disconnect().catch(() => undefined);
        session = await withTimeout(client.resumeSession(previous.sessionId, options as any), this.timeoutMs, "Reopening the chat").catch(
          () => undefined,
        );
      }
      session ??= await withTimeout(client.createSession(options as any), this.timeoutMs, "Opening a Copilot session");
      this.session = session;
      this.sessionStale = false;
      return session;
    })().finally(() => {
      this.sessionPromise = undefined;
    });
    return this.sessionPromise;
  }

  async send(prompt: string, opts: { includeActiveNote?: boolean } = {}): Promise<void> {
    const text = prompt.trim();
    if (!text || this.store.getState().busy) return;
    chatActions.addMessage(this.store, { role: "user", content: text });
    this.store.setState({ busy: true });
    this.segments.clear();

    let full = text;
    const active = opts.includeActiveNote ? this.app.workspace.getActiveFile() : null;
    if (active) full = `${text}\n\n(The user is currently viewing the note "${active.path}". Read it with vault_read_note if relevant.)`;

    try {
      chatActions.currentAssistant(this.store);
      chatActions.updateMessage(this.store, chatActions.currentAssistant(this.store).id, () => ({ status: "Connecting…" }));
      const session = await this.getSession();
      chatActions.updateMessage(this.store, chatActions.currentAssistant(this.store).id, () => ({ status: "Thinking…" }));
      await session.send({ prompt: full });
    } catch (err) {
      chatActions.endTurn(this.store);
      chatActions.addMessage(this.store, { role: "error", content: errorMessage(err) });
    }
  }

  async stop(): Promise<void> {
    for (const resolve of this.pendingPermissions.values()) resolve("deny");
    this.pendingPermissions.clear();
    await this.session?.abort().catch(() => undefined);
    chatActions.endTurn(this.store);
  }

  async newChat(): Promise<void> {
    await this.stop();
    const old = this.session;
    this.session = undefined;
    this.sessionStale = false;
    this.sessionApprovals.clear();
    this.store.setState({ messages: [] });
    await old?.disconnect().catch(() => undefined);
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
        await session.setModel(choice.model, choice.fusionTier ? { fusionTier: choice.fusionTier } : undefined);
      }
    } catch (err) {
      this.sessionStale = true;
      chatActions.addMessage(this.store, { role: "notice", content: `Model will switch on your next message (${errorMessage(err)}).` });
    }
  }

  /** Mode changes the available tools, so the session is reopened (keeping history) on the next message. */
  markSessionStale(): void {
    if (this.session) this.sessionStale = true;
  }

  resolvePermission(id: string, decision: Decision): void {
    const resolve = this.pendingPermissions.get(id);
    if (!resolve) return;
    this.pendingPermissions.delete(id);
    this.store.setState({ permission: undefined });
    resolve(decision);
  }

  private isInsideVault(p?: string): boolean {
    const base = this.vaultPath;
    if (!base || !p) return false;
    const rel = path.relative(base, path.resolve(base, p));
    return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== ".obsidian";
  }

  private describePermission(req: any): { title: string; detail?: string; sessionKey?: string } {
    switch (req.kind) {
      case "shell":
        return { title: "Run a shell command", detail: req.fullCommandText, sessionKey: undefined };
      case "write":
        return { title: `Edit file ${req.fileName ?? ""}`.trim(), detail: req.diff || req.intention, sessionKey: "write" };
      case "read":
        return { title: `Read ${req.path}`, detail: req.intention, sessionKey: "read" };
      case "url":
        return { title: `Fetch ${req.url}`, detail: req.intention, sessionKey: `url:${safeHost(req.url)}` };
      case "mcp":
        return {
          title: `Use ${req.toolTitle || req.toolName} (${req.serverDisplayName || req.serverName})`,
          detail: stringify(req.args, 1500),
          sessionKey: `mcp:${req.serverName}:${req.toolName}`,
        };
      case "custom-tool":
        return { title: humanizeTool(req.toolName), detail: stringify(req.args, 1500), sessionKey: `tool:${req.toolName}` };
      default:
        return { title: `Allow ${String(req.kind).replace(/-/g, " ")}?`, detail: req.intention ?? stringify(req, 800) };
    }
  }

  private async onPermission(req: any) {
    // User-installed CLI plugins (e.g. from ~/.copilot) ask to launch app extensions before the first reply;
    // they can't run inside Obsidian and would otherwise stall the turn.
    if (req.kind === "extension-launch") return { kind: "denied-interactively-by-user" as const };
    if (req.kind === "read" && this.isInsideVault(req.resolvedPath ?? req.path)) return { kind: "approved" as const };
    const info = this.describePermission(req);
    if (info.sessionKey && this.sessionApprovals.has(info.sessionKey)) return { kind: "approved" as const };

    const id = newId("perm");
    const decision = await new Promise<Decision>((resolve) => {
      this.pendingPermissions.set(id, resolve);
      this.store.setState({ permission: { id, kind: req.kind, ...info } });
    });
    if (decision === "deny") return { kind: "denied-interactively-by-user" as const };
    if (decision === "session" && info.sessionKey) this.sessionApprovals.add(info.sessionKey);
    return { kind: "approved" as const };
  }

  private renderSegments(): string {
    return [...this.segments.values()].filter((s) => s.trim()).join("\n\n");
  }

  /** Map SDK session events onto the chat store. Exposed for tests. */
  onEvent(event: { type: string; data?: any }): void {
    const data = event.data ?? {};
    if (data.fusion?.conversationScope === "review") return;
    const msgId = () => chatActions.currentAssistant(this.store).id;

    switch (event.type) {
      case "assistant.message_delta": {
        const key = data.messageId ?? "_";
        this.segments.set(key, (this.segments.get(key) ?? "") + (data.deltaContent ?? ""));
        const content = this.renderSegments();
        chatActions.updateMessage(this.store, msgId(), () => ({ content, status: undefined }));
        break;
      }
      case "assistant.message": {
        if (typeof data.content === "string" && data.content) this.segments.set(data.messageId ?? "_", data.content);
        const content = this.renderSegments();
        chatActions.updateMessage(this.store, msgId(), (m) => ({ content: content || m.content, model: data.fusion?.model ?? m.model ?? data.model }));
        break;
      }
      case "session.auto_mode_resolved":
        if (data.chosenModel) chatActions.updateMessage(this.store, msgId(), () => ({ model: data.chosenModel }));
        break;
      case "assistant.reasoning_delta":
        chatActions.appendReasoning(this.store, data.deltaContent ?? "");
        break;
      case "assistant.intent":
        if (data.intent) chatActions.updateMessage(this.store, msgId(), () => ({ status: `${data.intent}…` }));
        break;
      case "assistant.fusion_phase_started":
        chatActions.updateMessage(this.store, msgId(), () => ({
          status: `Fusion · ${data.phaseKind ?? data.role ?? "working"}${data.model ? ` · ${data.model}` : ""}`,
        }));
        break;
      case "tool.execution_start":
        if (HIDDEN_TOOLS.has(data.toolName)) break;
        chatActions.startTool(this.store, { id: data.toolCallId, name: data.mcpToolName ?? data.toolName, args: data.arguments });
        break;
      case "tool.execution_complete":
        chatActions.completeTool(
          this.store,
          data.toolCallId,
          data.success !== false,
          stringify(data.success === false ? data.error?.message : data.result?.content),
        );
        break;
      case "session.error":
        chatActions.endTurn(this.store);
        chatActions.addMessage(this.store, { role: "error", content: data.message ?? "Copilot reported an error." });
        break;
      case "session.idle":
        chatActions.endTurn(this.store);
        break;
    }
  }

  private async shutdown(): Promise<void> {
    this.disposed = true;
    for (const resolve of this.pendingPermissions.values()) resolve("deny");
    this.pendingPermissions.clear();
    const session = this.session;
    const client = this.client;
    this.session = undefined;
    this.client = undefined;
    this.connectPromise = undefined;
    await session?.disconnect().catch(() => undefined);
    if (client) await withTimeout(client.stop(), 5000, "Stopping the CLI").catch(() => client.forceStop().catch(() => undefined));
    this.store.setState({ connection: "idle", busy: false, permission: undefined });
  }

  async dispose(): Promise<void> {
    await this.shutdown();
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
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
