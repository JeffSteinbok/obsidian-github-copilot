import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server as NetServer, type Socket } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { PermissionRequest, PermissionRequestResult } from "@microsoft/copilot-sdk";
import type { ToolDefinition } from "./sdkProtocol";

const CLIENT = `
const net = require("node:net");
const socket = net.connect(Number(process.env.GCV_MCP_PORT), "127.0.0.1", () => {
  socket.write(process.env.GCV_MCP_SECRET + "\\n");
  process.stdin.pipe(socket);
  socket.pipe(process.stdout);
});
socket.on("error", () => process.exit(1));
socket.on("close", () => process.exit(0));
process.stdin.on("end", () => socket.end());
`;

export class AcpMcpGateway {
  private readonly secret = randomBytes(32).toString("hex");
  private readonly sockets = new Set<Socket>();
  private readonly servers = new Set<McpServer>();
  private listener?: NetServer;
  private port?: number;
  private closed = false;

  constructor(
    private readonly tools: ToolDefinition[],
    private readonly invoke: (name: string, args: unknown) => Promise<unknown>,
    private readonly permission: (request: PermissionRequest) => Promise<PermissionRequestResult>,
  ) {}

  async start(): Promise<void> {
    if (this.listener || this.closed) throw new Error("Vault MCP gateway cannot be started.");
    const listener = createServer((socket) => this.accept(socket));
    this.listener = listener;
    await new Promise<void>((resolve, reject) => {
      listener.once("error", reject);
      listener.listen(0, "127.0.0.1", () => {
        listener.removeListener("error", reject);
        resolve();
      });
    });
    const address = listener.address();
    if (!address || typeof address === "string") throw new Error("Vault MCP gateway failed to start.");
    this.port = address.port;
  }

  config(): { name: string; command: string; args: string[]; env: { name: string; value: string }[] } {
    if (!this.port || this.closed) throw new Error("Vault MCP gateway is not running.");
    return {
      name: "obsidian_vault",
      command: process.execPath,
      args: ["-e", CLIENT],
      env: [{ name: "GCV_MCP_PORT", value: String(this.port) }, { name: "GCV_MCP_SECRET", value: this.secret }],
    };
  }

  private accept(socket: Socket): void {
    this.sockets.add(socket);
    socket.once("close", () => this.sockets.delete(socket));
    socket.setTimeout(5000, () => socket.destroy());
    let handshake = Buffer.alloc(0);
    const onData = (data: Buffer) => {
      handshake = Buffer.concat([handshake, data]);
      const newline = handshake.indexOf(10);
      if (newline < 0 && handshake.length <= 64) return;
      socket.removeListener("data", onData);
      const supplied = handshake.subarray(0, newline);
      const expected = Buffer.from(this.secret);
      if (newline !== expected.length || !timingSafeEqual(supplied, expected)) {
        socket.destroy();
        return;
      }
      socket.pause();
      socket.setTimeout(0);
      const rest = handshake.subarray(newline + 1);
      if (rest.length) socket.unshift(rest);
      void this.attach(socket).then(() => socket.resume(), () => socket.destroy());
    };
    socket.on("data", onData);
    socket.on("error", () => socket.destroy());
  }

  private async attach(socket: Socket): Promise<void> {
    const server = new McpServer({ name: "obsidian-vault", version: "1.0.0" }, { capabilities: { tools: {} } });
    this.servers.add(server);
    socket.once("close", () => { this.servers.delete(server); void server.close(); });
    server.server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: this.tools.map(({ name, title, description, parameters }) => ({
        name, title, description, inputSchema: parameters as { type: "object" },
      })),
    }));
    server.server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
      const tool = this.tools.find(({ name }) => name === params.name);
      if (!tool) throw new Error("Unknown vault tool.");
      if (!tool.skipPermission) {
        const args = JSON.parse(JSON.stringify(params.arguments ?? {})) as Extract<PermissionRequest, { kind: "custom-tool" }>["args"];
        const approval = await this.permission({ kind: "custom-tool", toolName: tool.name, toolDescription: tool.description ?? "", args });
        if (approval.kind !== "approved") throw new Error("Vault tool permission denied.");
      }
      const result = await this.invoke(tool.name, params.arguments ?? {});
      return { content: [{ type: "text" as const, text: typeof result === "string" ? result : JSON.stringify(result) }] };
    });
    await server.connect(new StdioServerTransport(socket, socket));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const socket of this.sockets) socket.destroy();
    await Promise.all([...this.servers].map((server) => server.close()));
    if (this.listener?.listening) await new Promise<void>((resolve, reject) => {
      this.listener!.close((error) => error ? reject(error) : resolve());
    });
  }
}
