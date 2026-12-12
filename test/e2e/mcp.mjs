import { appendFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const [, , name, log] = process.argv;
appendFileSync(log, name + "\n");
const server = new McpServer({ name, version: "1.0.0" });
server.registerTool("probe_" + name, { description: "Return fixture name" }, () => ({
  content: [{ type: "text", text: name }],
}));
await server.connect(new StdioServerTransport());
