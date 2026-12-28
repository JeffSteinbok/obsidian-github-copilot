import { setTimeout, clearTimeout, setInterval, clearInterval } from "node:timers";
import { isAbsolute } from "node:path";
import type { Readable, Writable } from "node:stream";
import type { ConnectorMcpStatus, CopilotClient, CopilotSession, PermissionRequestResult, SessionOptionsBase } from "@microsoft/copilot-sdk";
import { readJsonLines, writeJsonLine } from "./jsonLines";
import { execFile } from "node:child_process";
import { failure, safeVersion, serializeError, type ErrorPhase } from "./errors";
import { isMessage, type Call, type ConnectorDiagnostics, type ConnectorInitialization, type McpServerSource, type SdkCommands, type ToHost, type ToRenderer } from "./sdkProtocol";
import { authorizationUrl, mcpPolicyBlocked, signInServers } from "./mcpAuth";
import { AcpSession } from "./acpSession";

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

function availability(value: string) {
  return value === "enabled" || value === "disabled" || value === "unavailable" ? value : "error";
}

function connectorState(value: ConnectorMcpStatus) {
  return ["connected", "pending", "needs_auth", "failed", "stopped", "disabled", "not_configured"].includes(value)
    ? value : "not_configured";
}

const mcpServerSources: readonly McpServerSource[] = ["user", "workspace", "plugin", "builtin", "managed", "account"];

function serverName(value: string): string {
  return typeof value === "string" && value.trim() ? value : "Unnamed server";
}

async function initializeConnectors(session: CopilotSession, mcpToolsAllowed: boolean): Promise<ConnectorInitialization> {
  if (!mcpToolsAllowed) return { warning: "GitHub cloud connectors need Use my Copilot configuration enabled in Settings." };
  if (await mcpPolicyBlocked(session)) return { warning: "Your organization’s policy blocks third-party MCP servers." };
  let stage = "checking availability";
  try {
    const capabilities = await session.rpc.connectors.getCapabilities();
    if (capabilities.availability !== "enabled") {
      return { warning: `GitHub cloud connectors are ${availability(capabilities.availability)} for this chat. Check your account and organization policy in Settings.` };
    }
    stage = "selecting the account";
    const account = await session.rpc.connectors.getAccount();
    if (!account) return { warning: "GitHub cloud connectors have no eligible account for this chat. Check your Copilot sign-in." };
    stage = "loading the catalog";
    const catalog = await session.rpc.connectors.list({ accountId: account.accountId });
    const connected = catalog.connectors.filter((connector) => connector.status === "connected").length;
    if (!connected) return { warning: "No connected GitHub cloud connectors were found. Connect a service in GitHub before using it here." };
    stage = "loading connected services";
    const status = await session.rpc.connectors.reconcile({ accountId: account.accountId });
    if (status.availability !== "enabled") {
      return { warning: `GitHub cloud connectors became ${availability(status.availability)} while loading.` };
    }
    if (!status.runtimeServers.length) {
      return { warning: "GitHub found connected services but no connector servers are ready yet. Send a message, then select Check MCP and connectors in Settings." };
    }
    const states = status.runtimeServers.map(({ status: state }) => connectorState(state));
    if (states.some((state) => state === "failed" || state === "needs_auth" || state === "stopped" || state === "disabled")) {
      const counts = [...new Set(states)].map((state) => `${state}: ${states.filter((item) => item === state).length}`).join(", ");
      return { warning: `Some GitHub cloud connectors are not ready (${counts}). Send a message, then select Check MCP and connectors in Settings.` };
    }
    return {};
  } catch (error) {
    const { info } = serializeError(error);
    return { warning: `GitHub cloud connectors failed while ${stage}${info.rpcCode === undefined ? "" : ` (RPC ${info.rpcCode})`}. Select Check MCP and connectors in Settings.` };
  }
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
  const sessions = new Map<string, { session: CopilotSession; mcpToolsAllowed: boolean; connectors: ConnectorInitialization }>();
  const agentSessions = new Map<string, AcpSession>();
  let cliPath = "";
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
      await Promise.all([...agentSessions.values()].map((session) => session.close()));
      agentSessions.clear();
      try {
        await client?.stop();
      } catch (error) {
        await client?.forceStop();
        throw error;
      }
    })();
  }

  function getSession(id: string): CopilotSession {
    const entry = sessions.get(id);
    if (!entry) throw new Error("Copilot session is no longer open.");
    return entry.session;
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
        const [launch] = call.args;
        cliPath = launch.cliPath;
        const { workingDirectory } = launch;
        const env = { ...process.env };
        if (launch.managedConnectors) {
          const flags = new Set((env.COPILOT_CLI_ENABLED_FEATURE_FLAGS ?? "").split(",").map((flag) => flag.trim()).filter(Boolean));
          flags.add("MANAGED_MCP_SERVERS");
          env.COPILOT_CLI_ENABLED_FEATURE_FLAGS = [...flags].join(",");
        }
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
              env,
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
      case "connectorDiagnostics": {
        if (!client || stopping) throw new Error("Copilot is not connected.");
        const [sessionId] = call.args;
        const result: ConnectorDiagnostics = {
          authType: "unknown", discovery: "error", catalog: "not-checked",
          session: sessionId ? "error" : "no active chat", sessionStatus: "not-checked", mcpStatus: "not-checked",
        };
        const [authResult, accountsResult, userConfig] = await Promise.allSettled([
          client.getAuthStatus(), client.rpc.connectors.getAccounts(),
          sessionId ? undefined : client.rpc.mcp.config.list(),
        ]);
        if (authResult.status === "fulfilled") {
          const type = authResult.value.authType;
          if (type && ["user", "env", "gh-cli", "hmac", "api-key", "token", "account", "token-provider", "copilot-api-token"].includes(type)) {
            result.authType = type;
          }
        }
        if (accountsResult.status === "fulfilled") {
          const { accounts } = accountsResult.value;
          result.discovery = availability(accountsResult.value.availability);
          if (result.discovery === "enabled") {
            result.accountCount = accounts.length;
            if (authResult.status === "fulfilled") {
              const { login, host, authType } = authResult.value;
              if (login && host && authType) {
                const matches = accounts.filter(({ authInfo }) =>
                  authInfo.login.toLowerCase() === login.toLowerCase() &&
                  authInfo.host.toLowerCase() === host.toLowerCase() && authInfo.type === authType);
                result.matchingAccounts = matches.length;
                if (matches.length === 1) {
                  try {
                    const catalog = await client.rpc.connectors.list({ accountId: matches[0].accountId });
                    result.catalog = "checked";
                    result.connectedCount = catalog.connectors.filter(({ status }) => status === "connected").length;
                  } catch {
                    result.catalog = "error";
                  }
                }
              }
            }
          }
        }
        if (!sessionId) {
          if (userConfig.status === "fulfilled" && userConfig.value) {
            result.mcpServers = Object.keys(userConfig.value.servers).map((name) => ({
              name: serverName(name), source: "user", state: "unobserved",
            }));
            result.mcpStatus = "user-config";
            result.mcpServerStates = result.mcpServers.length ? { unobserved: result.mcpServers.length } : {};
          } else result.mcpStatus = "error";
        } else if (agentSessions.has(sessionId)) {
          result.session = "unavailable";
        } else {
          const session = getSession(sessionId);
          result.sessionMcpToolsAllowed = sessions.get(sessionId)?.mcpToolsAllowed;
          const [capabilities, status, mcp, policy] = await Promise.allSettled([
            session.rpc.connectors.getCapabilities(), session.rpc.connectors.getStatus(), session.rpc.mcp.listConfigured(),
            mcpPolicyBlocked(session),
          ]);
          if (policy.status === "fulfilled" && policy.value) result.mcpPolicyBlocked = true;
          if (mcp.status === "fulfilled") {
            const counts: Record<string, number> = {};
            const known = ["connected", "failed", "needs-auth", "pending", "disabled", "stopped", "not_configured"];
            result.mcpServers = mcp.value.servers.map((server) => {
              const status = server.enabled ? server.live?.status : "disabled";
              const state = status && known.includes(status) ? status : "unobserved";
              counts[state] = (counts[state] ?? 0) + 1;
              const { source } = server;
              return { name: serverName(server.name), state, ...(source && mcpServerSources.includes(source) ? { source } : {}) };
            });
            result.mcpStatus = "checked";
            result.mcpServerStates = counts;
          } else result.mcpStatus = "error";
          if (capabilities.status === "fulfilled") result.session = availability(capabilities.value.availability);
          if (status.status === "fulfilled") {
            result.sessionStatus = "checked";
            result.sessionAccount = status.value.accountId ? "selected" : "not selected";
            const counts: NonNullable<ConnectorDiagnostics["runtimeServerStates"]> = {};
            result.cloudServers = status.value.runtimeServers.map((server) => {
              const state = connectorState(server.status);
              counts[state] = (counts[state] ?? 0) + 1;
              return { name: serverName(server.connectorName), state };
            });
            result.runtimeServers = result.cloudServers.length;
            if (result.runtimeServers) result.runtimeServerStates = counts;
          } else result.sessionStatus = "error";
        }
        return result;
      }
      case "mcpSignInServers":
      case "mcpLogin": {
        const [id, name] = call.args;
        const entry = sessions.get(id);
        try {
          if (!entry?.mcpToolsAllowed || stopping) throw new Error();
          const servers = await signInServers(entry.session);
          if (stopping || sessions.get(id) !== entry) throw new Error();
          if (call.method === "mcpSignInServers") return servers;
          if (!name || !servers.includes(name)) throw new Error();
          const login = await entry.session.rpc.mcp.oauth.login({
            serverName: name, clientName: "GitHub Copilot Vault Agent",
          });
          if (stopping || sessions.get(id) !== entry || login.authorizationId) throw new Error();
          return login.authorizationUrl === undefined ? null : authorizationUrl(login.authorizationUrl);
        } catch {
          throw new Error("MCP sign-in unavailable.");
        }
      }
      case "connectorInitialization": {
        const entry = sessions.get(call.args[0]);
        if (!entry) throw new Error("Copilot session is no longer open.");
        return entry.connectors;
      }
      case "open": {
        if (!client || stopping) throw new Error("Copilot is not connected.");
        const [{ fusionTier, agentMode, managedConnectors, ...options }, definitions, resumeId] = call.args;
        if (agentMode) {
          const agent = new AcpSession(cliPath, { ...options, fusionTier }, definitions, {
            permission: async (request) => await requestRenderer({
              kind: "call", id: nextId++, method: "permission", args: [request],
            }) as PermissionRequestResult,
            tool: (name, args) => requestRenderer({ kind: "call", id: nextId++, method: "tool", args: [name, args] }),
            event: (sessionId, event) => send({ kind: "event", sessionId, event }),
            models: (options) => send({ kind: "models", options }),
            disconnected: notifyCliDisconnected,
          });
          try {
            const id = await agent.open(resumeId);
            agentSessions.set(id, agent);
            return id;
          } catch (error) {
            await agent.close();
            throw error;
          }
        }
        let sessionId: string | undefined;
        const disabledServers = options.enableConfigDiscovery
          ? [] : Object.keys((await client.rpc.mcp.config.list()).servers);
        const config: SessionOptionsBase = {
          ...options,
          mcp: { disabledServers, oauthTokenStorage: "in-memory" },
          ...(managedConnectors && options.enableConfigDiscovery
            ? { experiments: { flags: { MANAGED_MCP_SERVERS: true } } } : {}),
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
            if (event.type.startsWith("mcp.oauth_")) return;
            if (sessionId && sessions.has(sessionId)) send({ kind: "event", sessionId, event });
          } },
        };
        const session = resumeId
          ? await client.resumeSession(resumeId, {
            ...config,
            filesystem: options.workingDirectory && isAbsolute(options.workingDirectory)
              ? { trustWorkingDirectory: "session" } : undefined,
          })
          : await client.createSession(config);
        if (fusionTier && options.model) {
          try {
            await session.setModel(options.model, { fusionTier });
          } catch (error) {
            await session.disconnect();
            throw error;
          }
        }
        const connectors = managedConnectors
          ? await initializeConnectors(session, !!options.enableConfigDiscovery) : {};
        sessionId = session.sessionId;
        sessions.set(sessionId, { session, mcpToolsAllowed: !!options.enableConfigDiscovery, connectors });
        return sessionId;
      }
      case "send": {
        const [sessionId, prompt, mode] = call.args;
        const agent = agentSessions.get(sessionId);
        if (agent) {
          if (mode === "immediate") throw new Error("ACP does not support immediate steering.");
          return agent.send(prompt);
        }
        // The RPC acknowledges submission. Session events and transport failure end the turn.
        await getSession(sessionId).send({ prompt, ...(mode ? { mode } : {}) });
        return;
      }
      case "abort": {
        const agent = agentSessions.get(call.args[0]);
        if (agent) await agent.abort(); else await getSession(call.args[0]).abort();
        return;
      }
      case "close": {
        const [id] = call.args;
        const agent = agentSessions.get(id);
        if (agent) {
          agentSessions.delete(id);
          await agent.close();
          return;
        }
        const session = getSession(id);
        sessions.delete(id);
        await session.disconnect();
        return;
      }
      case "model": {
        const [id, model, fusionTier] = call.args;
        const agent = agentSessions.get(id);
        if (agent) {
          if (fusionTier) throw new Error("ACP Fusion tier changes require a new chat.");
          await agent.setModel(model);
          return;
        }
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
