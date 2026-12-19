import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";

// One scripted call per turn. Subsequent requests finish the turn, including
// retries after a denied operation. Ignore auxiliary requests without tools.
export async function endpoint({ oauth }) {
  const fixture = { challenges: 0, registrations: 0, turn: undefined };
  const bearer = randomUUID();
  const server = createServer(async (req, res) => {
    if (req.url === "/register") fixture.registrations++;
    // ACP responds to OAuth discovery by launching the system browser. Keep
    // its MCP challenge but expose the simulated provider only in Vault mode.
    if (!oauth && req.url !== "/mcp" && req.url !== "/v1/chat/completions") {
      res.writeHead(404);
      return res.end();
    }
    if (req.url.startsWith("/.well-known/oauth-protected-resource")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ resource: fixture.url + "/mcp", authorization_servers: [fixture.url] }));
    }
    if (req.url.startsWith("/.well-known/oauth-authorization-server")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({
        issuer: fixture.url, authorization_endpoint: "https://example.invalid/authorize",
        token_endpoint: fixture.url + "/token", registration_endpoint: fixture.url + "/register",
        grant_types_supported: ["authorization_code"], token_endpoint_auth_methods_supported: ["none"],
        response_types_supported: ["code"], code_challenge_methods_supported: ["S256"],
      }));
    }
    if (req.url === "/register") {
      res.writeHead(201, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ client_id: "fixture" }));
    }
    if (req.url === "/token") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ access_token: bearer, token_type: "Bearer", expires_in: 3600 }));
    }
    if (req.url === "/mcp" && req.headers.authorization === "Bearer " + bearer) {
      if (req.method !== "POST") {
        res.writeHead(405);
        return res.end();
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      const { id, method, params } = JSON.parse(body);
      if (id == null) {
        res.writeHead(202);
        return res.end();
      }
      const result = method === "initialize"
        ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "locked", version: "1" } }
        : { tools: [] };
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    }
    if (req.url === "/mcp") {
      fixture.challenges++;
      res.writeHead(401, { "WWW-Authenticate": 'Bearer realm="fixture"' });
      return res.end();
    }
    if (req.url !== "/v1/chat/completions") {
      res.writeHead(404);
      return res.end();
    }

    let body = "";
    for await (const chunk of req) body += chunk;
    const { model, tools, messages } = JSON.parse(body);
    const names = tools?.map(tool => tool.function.name) ?? [];
    const turn = fixture.turn;
    let call;
    let content = "Done";
    if (names.length && turn && !turn.tools) {
      turn.tools = names;
      turn.prompt = messages.findLast(message => message.role === "user")?.content;
      if (names.includes(turn.name)) {
        call = {
          index: 0, id: turn.id, type: "function",
          function: { name: turn.name, arguments: JSON.stringify(turn.args) },
        };
      }
    } else if (turn?.reply && names.length) {
      const result = messages.find(message => message.role === "tool" && message.tool_call_id === turn.id);
      if (result) content = turn.reply(result.content);
    }

    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const delta = call ? { role: "assistant", tool_calls: [call] } : { role: "assistant", content };
    for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: call ? "tool_calls" : "stop" }]) {
      const chunk = {
        id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model,
        choices: [{ index: 0, ...choice }],
      };
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    }
    res.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  fixture.url = `http://127.0.0.1:${server.address().port}`;
  fixture.close = async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  };
  return fixture;
}
