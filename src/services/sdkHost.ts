import { setTimeout, clearTimeout } from "node:timers";
import { CopilotClient, RuntimeConnection, type CopilotSession, type PermissionRequestResult } from "@microsoft/copilot-sdk";
import { readJsonLines, writeJsonLine } from "./jsonLines";
import { errorCode, startupIssue } from "./logger";
import { isMessage, type Call, type SdkCommands, type ToHost, type ToRenderer } from "./sdkProtocol";

let client: CopilotClient | undefined;
let stopping: Promise<void> | undefined;
const sessions = new Map<string, CopilotSession>();
const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
let nextId = 0;
let disconnected = false;

function send(message: ToRenderer): void {
  if (!disconnected) writeJsonLine(process.stdout, message, disconnect);
}

function stop(): Promise<void> {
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
        throw new Error(`Node.js ${process.versions.node} is not supported. Select Node.js 22.12 or newer in plugin settings.`);
      }
      const [{ cliPath, workingDirectory }] = call.args;
      client = new CopilotClient({
        mode: "coding-agent",
        observability: { logLevel: "none" },
        runtime: RuntimeConnection.forSpawnedStdio({ path: cliPath, workingDirectory, env: process.env }),
      });
      let phase = "CLI handshake";
      try {
        await client.start();
        phase = "CLI status and authentication";
        const [status, auth] = await Promise.all([client.getStatus(), client.getAuthStatus()]);
        phase = "model catalog";
        const catalog = auth.isAuthenticated ? await client.rpc.models.list({}) : { models: [] };
        return { version: status.version, authenticated: auth.isAuthenticated, login: auth.login, catalog };
      } catch (error) {
        const detail = errorCode(error) ?? (error instanceof Error ? startupIssue(error.message) : undefined);
        throw new Error(`Copilot ${phase} failed${detail ? ` (${detail})` : ""}. Check the CLI installation and sign-in.`);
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
    case "send": await getSession(call.args[0]).send({ prompt: call.args[1] }); return;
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

readJsonLines(process.stdin, (value) => {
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
    (error: unknown) => send({
      kind: "reply", id: message.id, error: error instanceof Error ? error.message : String(error),
    }),
  );
}, disconnect);

function disconnect(error?: Error): void {
  if (disconnected) return;
  disconnected = true;
  for (const callback of pending.values()) callback.reject(new Error("Obsidian disconnected from Copilot."));
  pending.clear();
  const timer = setTimeout(() => process.exit(1), 2000);
  void stop().then(
    () => { clearTimeout(timer); process.exit(error ? 1 : 0); },
    () => { clearTimeout(timer); process.exit(1); },
  );
}

process.stdout.on("error", disconnect);
process.stdin.once("end", disconnect);
send({ kind: "ready", nodeVersion: process.versions.node });
