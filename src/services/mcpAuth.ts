import type { CopilotSession } from "@microsoft/copilot-sdk";

export async function mcpPolicyBlocked(session: CopilotSession): Promise<boolean> {
  try {
    return (await session.rpc.metadata.snapshot()).mcp3pEnabled === false;
  } catch {
    // Older runtimes may lack metadata. Never fall back to the starting mcp.list RPC.
    return false;
  }
}

export async function signInServers(session: CopilotSession): Promise<string[]> {
  // Fail closed on missing policy information for interactive authentication.
  if ((await session.rpc.metadata.snapshot()).mcp3pEnabled !== true) return [];
  const { servers } = await session.rpc.mcp.listConfigured();
  return servers.filter(({ name, source, enabled, live }) =>
    source === "user" && enabled === true && live?.status === "needs-auth" &&
    typeof name === "string" && /^[\w.-][\w. -]{0,127}$/.test(name) && name === name.trim()
  ).map(({ name }) => name);
}

// The CLI owns discovery, PKCE, the loopback listener and token exchange. Only
// pass a browser request to the renderer, never callback data or raw errors.
export function authorizationUrl(value: string): string {
  const invalid = new Error("Invalid MCP sign-in request.");
  if (typeof value !== "string" || !/^https:\/\//i.test(value) || /[\s\\#]/.test(value)) throw invalid;
  const url = new URL(value);
  const param = (key: string) => {
    const values = url.searchParams.getAll(key);
    if (values.length !== 1 || !values[0]) throw invalid;
    return values[0];
  };
  if (url.username || url.password || param("response_type") !== "code" ||
      param("code_challenge_method") !== "S256") throw invalid;
  param("state");
  param("code_challenge");
  const redirect = new URL(param("redirect_uri"));
  if (redirect.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname) ||
      !redirect.port || redirect.username || redirect.password || redirect.search || redirect.hash) throw invalid;
  return url.href;
}
