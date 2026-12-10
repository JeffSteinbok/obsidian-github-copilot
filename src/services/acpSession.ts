import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { clearTimeout as clearNodeTimeout, setTimeout as setNodeTimeout } from "node:timers";
import { ClientApp, ndJsonStream, PROTOCOL_VERSION, type ClientConnection, type NewSessionResponse, type SessionConfigOption, type SessionUpdate } from "@agentclientprotocol/sdk";
import type { PermissionRequest, PermissionRequestResult, SessionEvent } from "@microsoft/copilot-sdk";
import { AcpMcpGateway } from "./acpMcpGateway";
import type { SdkSessionOptions, ToolDefinition } from "./sdkProtocol";
import type { ModelOption } from "./models";

type Callbacks = {
  permission(request: PermissionRequest): Promise<PermissionRequestResult>;
  tool(name: string, args: unknown): Promise<unknown>;
  event(sessionId: string, event: SessionEvent): void;
  models(options: ModelOption[]): void;
  disconnected(): void;
};

function envelope() {
  return { id: randomUUID(), parentId: null, timestamp: new Date().toISOString() };
}

export class AcpSession {
  private readonly gateway: AcpMcpGateway;
  private process?: ChildProcessWithoutNullStreams;
  private processClosed?: Promise<void>;
  private connection?: ClientConnection;
  private sessionId?: string;
  private modelOption?: string;
  private stopped = false;
  private readonly calls = new Map<string, Extract<SessionUpdate, { sessionUpdate: "tool_call" }>>();
  private messageIndex = 0;

  constructor(
    private readonly cliPath: string,
    private readonly options: SdkSessionOptions,
    tools: ToolDefinition[],
    private readonly callbacks: Callbacks,
  ) {
    this.gateway = new AcpMcpGateway(tools, (name, args) => callbacks.tool(name, args), (request) => callbacks.permission(request));
  }

  async open(resumeId?: string): Promise<string> {
    if (!this.options.workingDirectory) throw new Error("ACP requires a local vault directory.");
    await this.gateway.start();
    const args = ["--acp", "--stdio"];
    if (this.options.fusionTier) args.push("--model", "fusion", "--fusion-tier", this.options.fusionTier);
    else if (this.options.model) args.push("--model", this.options.model);
    const js = /\.js$/i.test(this.cliPath);
    const child = spawn(js ? process.execPath : this.cliPath, js ? [this.cliPath, ...args] : args, {
      cwd: this.options.workingDirectory, env: process.env, windowsHide: true,
    });
    this.process = child;
    this.processClosed = new Promise((resolve) => child.once("close", () => resolve()));
    child.stderr.resume();
    child.stdin.on("error", () => { if (!this.stopped) this.callbacks.disconnected(); });
    child.once("error", () => { if (!this.stopped) this.callbacks.disconnected(); });
    child.once("close", () => { if (!this.stopped) this.callbacks.disconnected(); });
    const client = new ClientApp();
    client.onRequest("session/request_permission", async ({ params }) => {
      const { toolCall } = params;
      const observed = this.calls.get(toolCall.toolCallId);
      const details = {
        kind: toolCall.kind ?? observed?.kind,
        input: toolCall.rawInput ?? observed?.rawInput,
        locations: toolCall.locations ?? observed?.locations,
        content: toolCall.content ?? observed?.content,
      };
      if (details.input == null && !details.locations?.length && !details.content?.length) {
        return { outcome: { outcome: "cancelled" } };
      }
      const args = JSON.parse(JSON.stringify(details)) as Extract<PermissionRequest, { kind: "mcp" }>["args"];
      const title = toolCall.title ?? observed?.title ?? "Agent operation";
      const decision = await this.callbacks.permission({
        kind: "mcp", serverName: "ACP agent", toolName: title, toolTitle: title, readOnly: false, args,
      });
      const allow = params.options.find((option) => option.kind === "allow_once");
      return decision.kind === "approved" && allow
        ? { outcome: { outcome: "selected", optionId: allow.optionId } }
        : { outcome: { outcome: "cancelled" } };
    });
    client.onNotification("session/update", ({ params }) => this.update(params.sessionId, params.update));
    const stream = ndJsonStream(
      Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    );
    const connection = client.connect(stream);
    this.connection = connection;
    const initialized = await connection.agent.request("initialize", {
      protocolVersion: PROTOCOL_VERSION, clientCapabilities: {}, clientInfo: { name: "obsidian-copilot-vault", version: "0.1.5" },
    });
    if (initialized.protocolVersion !== PROTOCOL_VERSION) throw new Error("The Copilot ACP protocol version is unsupported.");
    const params = { cwd: this.options.workingDirectory, mcpServers: [this.gateway.config()] };
    let response: NewSessionResponse;
    if (resumeId) {
      if (!initialized.agentCapabilities?.loadSession) throw new Error("This ACP agent does not support resuming chats.");
      const loaded = await connection.agent.request("session/load", { ...params, sessionId: resumeId });
      response = loaded ? { ...loaded, sessionId: resumeId } : { sessionId: resumeId };
    } else {
      response = await connection.agent.request("session/new", params);
    }
    this.sessionId = response.sessionId;
    this.updateModels(response.configOptions ?? []);
    return response.sessionId;
  }

  private updateModels(options: SessionConfigOption[]): void {
    const option = options.find((item) => item.type === "select" && item.category === "model");
    if (!option || option.type !== "select") {
      this.modelOption = undefined;
      this.callbacks.models([]);
      return;
    }
    this.modelOption = option.id;
    const values = option.options.flatMap((item) => "options" in item ? item.options : [item]);
    const unique = [...new Map(values.map((item) => [item.value, item])).values()];
    const labels = unique.map((item) => item.value === "fusion" ? "Copilot Fusion" : item.name);
    const hasFusionMetadata = unique.some((item) => /fusion/i.test(`${item.value} ${item.name} ${item.description ?? ""}`)) ||
      options.some((item) => item.id !== option.id && /fusion|tier/i.test(`${item.id} ${item.name}`));
    this.callbacks.models(unique.map((item, index) => ({
      value: item.value,
      label: labels.indexOf(labels[index]) === labels.lastIndexOf(labels[index])
        ? labels[index] : `${labels[index]} (${item.value})`,
      description: item.value === "auto" && !hasFusionMetadata
        ? `${item.description ? `${item.description.replace(/[.!?]*$/, ".")} ` : ""}ACP does not identify Fusion or show its tier.`
        : item.description ?? undefined,
      group: item.value === "fusion" ? "fusion" : item.value === "auto" ? "auto" : "model",
    })));
  }

  private update(sessionId: string, update: SessionUpdate): void {
    if (!this.sessionId || sessionId !== this.sessionId || this.stopped) return;
    const base = envelope();
    if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
      this.callbacks.event(sessionId, {
        ...base, ephemeral: true, type: "assistant.message_delta",
        data: { messageId: `acp-${this.messageIndex}`, deltaContent: update.content.text },
      });
    } else if (update.sessionUpdate === "agent_thought_chunk" && update.content.type === "text") {
      this.callbacks.event(sessionId, {
        ...base, ephemeral: true, type: "assistant.reasoning_delta", data: { reasoningId: `acp-${this.messageIndex}`, deltaContent: update.content.text },
      });
    } else if (update.sessionUpdate === "tool_call") {
      this.calls.set(update.toolCallId, update);
      this.messageIndex++;
      const args = update.rawInput == null ? undefined :
        JSON.parse(JSON.stringify(update.rawInput)) as Extract<PermissionRequest, { kind: "custom-tool" }>["args"];
      this.callbacks.event(sessionId, {
        ...base, type: "tool.execution_start",
        data: { toolCallId: update.toolCallId, toolName: update.name ?? update.title, arguments: args },
      });
    } else if (update.sessionUpdate === "config_option_update") {
      this.updateModels(update.configOptions);
    } else if (update.sessionUpdate === "tool_call_update") {
      const observed = this.calls.get(update.toolCallId);
      if (observed) this.calls.set(update.toolCallId, {
        ...observed,
        title: update.title ?? observed.title,
        kind: update.kind ?? observed.kind,
        rawInput: update.rawInput ?? observed.rawInput,
        locations: update.locations ?? observed.locations,
        content: update.content ?? observed.content,
      });
      if (update.status === "completed" || update.status === "failed") {
        this.callbacks.event(sessionId, {
          ...base, type: "tool.execution_complete",
          data: { toolCallId: update.toolCallId, success: update.status === "completed" },
        });
        this.calls.delete(update.toolCallId);
      }
    }
  }

  async send(prompt: string): Promise<void> {
    const sessionId = this.requireSession();
    this.calls.clear();
    this.messageIndex = 0;
    const result = await this.connection!.agent.request("session/prompt", {
      sessionId, prompt: [{ type: "text", text: prompt }],
    });
    if (result.stopReason !== "end_turn" && result.stopReason !== "cancelled") {
      throw new Error(`Copilot ACP stopped: ${result.stopReason}.`);
    }
    this.callbacks.event(sessionId, {
      ...envelope(), ephemeral: true, type: "session.idle", data: { aborted: result.stopReason === "cancelled" },
    });
  }

  async abort(): Promise<void> {
    await this.connection!.agent.notify("session/cancel", { sessionId: this.requireSession() });
  }

  async setModel(model: string): Promise<void> {
    if (!this.modelOption) throw new Error("This ACP agent does not advertise a model selector.");
    await this.connection!.agent.request("session/set_config_option", {
      sessionId: this.requireSession(), configId: this.modelOption, value: model,
    });
  }

  private requireSession(): string {
    if (!this.connection || !this.sessionId || this.stopped) throw new Error("The ACP session is closed.");
    return this.sessionId;
  }

  async close(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.connection?.close();
    this.process?.stdin.end();
    this.process?.kill("SIGTERM");
    const timer = this.process && setNodeTimeout(this.process.kill.bind(this.process, "SIGKILL"), 5_000);
    timer?.unref();
    try {
      await this.gateway.close();
    } finally {
      try {
        await this.processClosed;
      } finally {
        if (timer) clearNodeTimeout(timer);
      }
    }
  }
}
