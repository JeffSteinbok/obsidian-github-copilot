import type { CopilotSession } from "@microsoft/copilot-sdk";
import { authorizationUrl, signInServers } from "./mcpAuth";

function browserRequest() {
  const url = new URL("https://example.invalid/authorize");
  url.search = new URLSearchParams({
    response_type: "code", code_challenge_method: "S256", state: crypto.randomUUID(),
    code_challenge: crypto.randomUUID(), redirect_uri: "http://127.0.0.1:9100/",
  }).toString();
  return url;
}

it("accepts the CLI loopback code flow and refuses ambiguous or unsafe browser requests", () => {
  const url = browserRequest();
  expect(new URL(authorizationUrl(url.href)).origin).toBe(url.origin);
  for (const bad of ["javascript:void(0)", "https://", url.href.replace("https:", "http:"),
    url.href.replace("example", "user@example"), url.href + "#fragment", url.href + "&state="]) {
    expect(() => authorizationUrl(bad)).toThrow();
  }
  for (const [name, value] of [
    ["state", ""], ["code_challenge", ""], ["response_type", "token"], ["code_challenge_method", "plain"],
    ["redirect_uri", "https://example.invalid/"], ["redirect_uri", "http://localhost.example.invalid:9100/"],
    ["redirect_uri", "http://localhost/"], ["redirect_uri", "http://localhost:9100/?extra"],
  ]) {
    const bad = browserRequest();
    bad.searchParams.set(name, value);
    expect(() => authorizationUrl(bad.href)).toThrow();
  }
});

it("only offers observed, enabled user servers and honors policy", async () => {
  const server = { name: "Docs", enabled: true, source: "user", live: { status: "needs-auth" } };
  const listConfigured = vi.fn().mockResolvedValue({ servers: [
    server, { ...server, name: "hidden\nname" }, { ...server, enabled: false },
    { ...server, live: undefined }, { ...server, live: { status: "pending" } },
    ...["builtin", "managed", "workspace", "account", "plugin", undefined].map(source => ({ ...server, source })),
  ] });
  const snapshot = vi.fn();
  const session = { rpc: { mcp: { listConfigured }, metadata: { snapshot } } } as unknown as CopilotSession;
  for (const mcp3pEnabled of [false, undefined]) {
    snapshot.mockResolvedValue({ mcp3pEnabled });
    expect(await signInServers(session)).toEqual([]);
  }
  expect(listConfigured).not.toHaveBeenCalled();
  snapshot.mockResolvedValue({ mcp3pEnabled: true });
  expect(await signInServers(session)).toEqual(["Docs"]);
});
