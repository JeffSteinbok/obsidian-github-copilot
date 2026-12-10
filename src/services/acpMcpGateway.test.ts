// @vitest-environment node
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AcpMcpGateway } from "./acpMcpGateway";

it("routes vault tools through the gateway and checks write permission", async () => {
  const invoke = vi.fn(async (_name: string, args: unknown) => JSON.stringify(args));
  const permission = vi.fn(async () => ({ kind: "approved" as const }));
  const gateway = new AcpMcpGateway([
    { name: "vault_read_note", description: "Read a note", parameters: { type: "object" }, skipPermission: true },
    { name: "vault_edit_note", description: "Edit a note", parameters: { type: "object" } },
  ], invoke, permission);
  await gateway.start();
  const config = gateway.config();
  const client = new Client({ name: "fixture", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: config.command, args: config.args, env: Object.fromEntries(config.env.map(({ name, value }) => [name, value])),
  });
  try {
    await client.connect(transport);
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(["vault_read_note", "vault_edit_note"]);
    await client.callTool({ name: "vault_read_note", arguments: { path: "note.md" } });
    expect(permission).not.toHaveBeenCalled();
    await client.callTool({ name: "vault_edit_note", arguments: { path: "note.md" } });
    expect(permission).toHaveBeenCalledWith({
      kind: "custom-tool", toolName: "vault_edit_note", toolDescription: "Edit a note", args: { path: "note.md" },
    });
    expect(invoke).toHaveBeenCalledTimes(2);
  } finally {
    await client.close();
    await gateway.close();
  }
});

it("does not execute a denied write", async () => {
  const invoke = vi.fn();
  const gateway = new AcpMcpGateway([
    { name: "vault_edit_note", description: "Edit a note", parameters: { type: "object" } },
  ], invoke, async () => ({ kind: "denied-interactively-by-user" }));
  await gateway.start();
  const config = gateway.config();
  const client = new Client({ name: "fixture", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: config.command, args: config.args, env: Object.fromEntries(config.env.map(({ name, value }) => [name, value])),
  });
  try {
    await client.connect(transport);
    await expect(client.callTool({ name: "vault_edit_note", arguments: {} })).rejects.toThrow("Vault tool permission denied");
    expect(invoke).not.toHaveBeenCalled();
  } finally {
    await client.close();
    await gateway.close();
  }
});
