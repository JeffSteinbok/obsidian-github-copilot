import { createServer } from "node:http";
import { once } from "node:events";

// One scripted call per turn. Subsequent requests finish the turn, including
// retries after a denied operation. Ignore auxiliary requests without tools.
export async function endpoint() {
  const fixture = { challenges: 0, turn: undefined };
  const server = createServer(async (req, res) => {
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
    const { model, tools } = JSON.parse(body);
    const names = tools?.map(tool => tool.function.name) ?? [];
    const turn = fixture.turn;
    let call;
    if (names.length && turn && !turn.tools) {
      turn.tools = names;
      if (names.includes(turn.name)) {
        call = {
          index: 0, id: turn.id, type: "function",
          function: { name: turn.name, arguments: JSON.stringify(turn.args) },
        };
      }
    }

    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const delta = call ? { role: "assistant", tool_calls: [call] } : { role: "assistant", content: "Done" };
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
  fixture.close = () => {
    server.close();
    server.closeAllConnections();
  };
  return fixture;
}
