import { setTimeout, clearTimeout, setInterval, clearInterval } from "node:timers";
import type { Readable, Writable } from "node:stream";
import type { CopilotClient, CopilotSession, PermissionRequestResult } from "@microsoft/copilot-sdk";
import { readJsonLines, writeJsonLine } from "./jsonLines";
import { execFile } from "node:child_process";
import { failure, safeVersion, serializeError, type ErrorPhase } from "./errors";
import { isMessage, type Call, type SdkCommands, type ToHost, type ToRenderer } from "./sdkProtocol";

function probeCliVersion(path: string): Promise<string | undefined> {
  const js = /\.js$/i.test(path);
  return new Promise((resolve) => {
    execFile(js ? process.execPath : path, js ? [path, "--version"] : ["--version"],
      { timeout: 1500, maxBuffer: 4096, windowsHide: true }, (error, stdout) => {
        const version = /^(?:GitHub Copilot CLI\s+)?v?(\d+\.\d+\.\d+(?:[-+][a-z0-9.-]*[a-z0-9])?)(?=\.?(?:\s|$))/im.exec(stdout)?.[1];
        resolve(error ? undefined : safeVersion(version));
      });
  });
}

interface HostDependencies {
  input: Readable;
  output: Writable;
  // Load lazily so unsupported Node versions can still report a structured error.
  Client: () => Promise<Pick<typeof import("@microsoft/copilot-sdk"), "CopilotClient" | "RuntimeConnection">>;
  exit: (code: number) => void;
}

export function startHost({ input, output, Client, exit }: HostDependencies): void {
  let client: CopilotClient | undefined;
  let stopping: Promise<void> | undefined;
  const sessions = new Map<string, CopilotSession>();
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let nextId = 0;
  let disconnected = false;
  let cliDisconnected = false;
  let healthCheck: ReturnType<typeof setInterval> | undefined;
  let checking = false;

  function notifyCliDisconnected(): void {
    if (cliDisconnected || stopping) return;
    cliDisconnected = true;
    clearInterval(healthCheck);
    send({ kind: "disconnected" });
  }

  function monitorConnection(runtime: CopilotClient): void {
    healthCheck = setInterval(() => {
      if (checking || stopping) return;
      checking = true;
      void runtime.getStatus().catch((error: unknown) => {
        if (serializeError(error).info.connection) notifyCliDisconnected();
      }).finally(() => { checking = false; });
    }, 2000);
    healthCheck.unref();
  }

  function send(message: ToRenderer): void {
    if (!disconnected) writeJsonLine(output, message, disconnect);
  }

  function stop(): Promise<void> {
    clearInterval(healthCheck);
    return stopping ??= (async () => {
      try {
        await client?.stop();
      } catch (error) {
        await client?.forceStop();
        throw error;
      }
    })();
  }

  function getSession(id: string): CopilotSession {
    const session = sessions.get(id);
    if (!session) throw new Error("Copilot session is no longer open.");
    return session;
  }

  function requestRenderer(call: Extract<ToRenderer, { kind: "call" }>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (disconnected) {
        reject(new Error("Obsidian disconnected from Copilot."));
        return;
      }
      pending.set(call.id, { resolve, reject });
      send(call);
    });
  }

  async function run(call: Call<SdkCommands>) {
    switch (call.method) {
      case "connect": {
        if (client) throw new Error("Copilot is already connected.");
        const [major, minor] = process.versions.node.split(".").map(Number);
        if (!(major > 22 || (major === 22 && minor >= 12) || (major === 20 && minor >= 19))) {
          throw failure("node-unsupported", { nodeVersion: process.versions.node });
        }
        const [{ cliPath, workingDirectory }] = call.args;
        let phase: ErrorPhase = "handshake";
        let cliVersion: string | undefined;
        try {
          // Check Node before initializing the SDK so old binaries can report their version.
          const { CopilotClient, RuntimeConnection } = await Client();
          if (stopping) throw new Error("Copilot is stopping.");
          client = new CopilotClient({
            mode: "coding-agent",
            observability: { logLevel: "none" },
            runtime: RuntimeConnection.forSpawnedStdio({
              ...(/\.js$/i.test(cliPath) ? { path: process.execPath, args: [cliPath] } : { path: cliPath }),
              workingDirectory,
              env: process.env,
            }),
          });
          await client.start();
          phase = "status";
          const [status, auth] = await Promise.all([client.getStatus(), client.getAuthStatus()]);
          cliVersion = safeVersion(status.version);
          phase = "catalog";
          const catalog = auth.isAuthenticated ? await client.rpc.models.list({}) : { models: [] };
          monitorConnection(client);
          return { version: status.version, authenticated: auth.isAuthenticated, login: auth.login, catalog };
        } catch (error) {
          const serialized = serializeError(error, phase);
          serialized.info.cliVersion = serialized.info.protocol ? await probeCliVersion(cliPath) : cliVersion;
          throw serialized;
        }
      }
      case "open": {
        if (!client || stopping) throw new Error("Copilot is not connected.");
        const [{ fusionTier, ...options }, definitions, resumeId] = call.args;
        let sessionId: string | undefined;
        const config: Parameters<CopilotClient["createSession"]>[0] = {
          ...options,
          tools: {
            availableTools: [
              ...definitions.map(({ name }) => `custom:${name}`),
              ...(options.enableConfigDiscovery ? ["mcp:*"] : []),
            ],
            definitions: definitions.map((tool) => ({
              ...tool,
              handler: (args) => requestRenderer({ kind: "call", id: nextId++, method: "tool", args: [tool.name, args] }),
            })),
          },
          permissions: {
            onRequest: async (request) => await requestRenderer({
              kind: "call", id: nextId++, method: "permission", args: [request],
            }) as PermissionRequestResult,
          },
          events: { streaming: true, onEvent: (event) => {
            if (sessionId && sessions.has(sessionId)) send({ kind: "event", sessionId, event });
          } },
        };
        const session = resumeId ? await client.resumeSession(resumeId, config) : await client.createSession(config);
        if (fusionTier && options.model) {
          try {
            await session.setModel(options.model, { fusionTier });
          } catch (error) {
            await session.disconnect();
            throw error;
          }
        }
        sessionId = session.sessionId;
        sessions.set(sessionId, session);
        return sessionId;
      }
      case "send": {
        const [sessionId, prompt] = call.args;
        // The RPC acknowledges submission. Session events and transport failure end the turn.
        await getSession(sessionId).send({ prompt });
        return;
      }
      case "abort": await getSession(call.args[0]).abort(); return;
      case "close": {
        const [id] = call.args;
        const session = getSession(id);
        sessions.delete(id);
        await session.disconnect();
        return;
      }
      case "model": {
        const [id, model, fusionTier] = call.args;
        await getSession(id).setModel(model, fusionTier ? { fusionTier } : undefined);
        return;
      }
      case "stop": await stop(); return;
    }
  }

  readJsonLines(input, (value) => {
    if (!isMessage(value) || (value.kind !== "call" && value.kind !== "reply")) throw new Error("Unexpected renderer message");
    const message = value as ToHost;
    if (message.kind === "reply") {
      const callback = pending.get(message.id);
      pending.delete(message.id);
      if ("error" in message) callback?.reject(new Error(message.error));
      else callback?.resolve(message.value);
      return;
    }
    void run(message).then(
      (value) => send({ kind: "reply", id: message.id, value }),
      (error: unknown) => {
        const phase = message.method === "open" || message.method === "send" ? message.method : undefined;
        const { message: detail, info } = serializeError(error, phase);
        send({ kind: "reply", id: message.id, error: detail, info });
        if (info.connection && message.method !== "connect") notifyCliDisconnected();
      },
    );
  }, disconnect);

  function disconnect(error?: Error): void {
    if (disconnected) return;
    disconnected = true;
    for (const callback of pending.values()) callback.reject(new Error("Obsidian disconnected from Copilot."));
    pending.clear();
    const timer = setTimeout(() => exit(1), 2000);
    void stop().then(
      () => { clearTimeout(timer); exit(error ? 1 : 0); },
      () => { clearTimeout(timer); exit(1); },
    );
  }

  output.on("error", disconnect);
  input.once("end", disconnect);
  send({ kind: "ready", nodeVersion: process.versions.node });
}
