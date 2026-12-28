const enabled = { discovery: "enabled", session: "enabled", accountCount: 1, matchingAccounts: 1, catalog: "checked" };
const reconciled = { ...enabled, connectedCount: 1, sessionAccount: "selected", runtimeServers: 1 };

export const connectorCases = [
  { mode: "connector-disabled", warning: /disabled for this chat/, diagnostics: { discovery: "disabled", session: "disabled" } },
  { mode: "connector-unavailable", warning: /unavailable for this chat/, diagnostics: { discovery: "unavailable", session: "unavailable" } },
  {
    mode: "connector-no-account", warning: /no eligible account/,
    diagnostics: { discovery: "enabled", session: "enabled", accountCount: 0, matchingAccounts: 0 },
  },
  { mode: "connector-empty", warning: /No connected GitHub cloud connectors/, diagnostics: { ...enabled, connectedCount: 0 } },
  {
    mode: "connector-no-projection", warning: /no connector servers are ready yet/,
    diagnostics: { ...reconciled, runtimeServers: 0 },
  },
  {
    mode: "connector-server-failed", warning: /not ready \(failed: 1\)/,
    diagnostics: { ...reconciled, runtimeServerStates: { failed: 1 }, cloudServers: [{ name: "fake-service", state: "failed" }] },
  },
  {
    mode: "connector-policy", warning: /policy blocks third-party MCP/,
    diagnostics: { ...enabled, connectedCount: 1, mcpPolicyBlocked: true },
  },
  {
    mode: "connector-enabled", warning: undefined,
    diagnostics: {
      ...reconciled, runtimeServerStates: { connected: 1 }, cloudServers: [{ name: "fake-service", state: "connected" }],
      mcpServerStates: { connected: 1 }, mcpServers: [{ name: "example-mcp", state: "connected", source: "user" }],
    },
  },
].map(({ mode, warning, diagnostics }) => ({
  mode, warning,
  diagnostics: {
    authType: "user", catalog: "not-checked", sessionStatus: "checked", sessionMcpToolsAllowed: true,
    sessionAccount: "not selected", runtimeServers: 0, cloudServers: [], mcpStatus: "checked", mcpServerStates: {}, mcpServers: [],
    ...diagnostics,
  },
}));
