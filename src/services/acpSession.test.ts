// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AcpSession } from "./acpSession";

const agent = `
const readline = require("node:readline");
require("node:fs").writeFileSync("agent.pid", String(process.pid));
const send = (message) => process.stdout.write(JSON.stringify({jsonrpc:"2.0", ...message}) + "\\n");
const rl = readline.createInterface({input:process.stdin});
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "initialize") send({id:m.id,result:{protocolVersion:1,agentCapabilities:{loadSession:process.argv.includes("resume")}}});
  else if (m.method === "session/load") send({id:m.id,result:{configOptions:[]}});
  else if (m.method === "session/new") {
    if (!m.params.mcpServers.some((s) => s.name === "obsidian_vault")) throw Error("missing vault server");
    const options = process.argv.includes("auto")
      ? [{value:"auto",name:"Auto",description:"Let Copilot pick the best model"}]
      : [{value:"fusion",name:"Auto"},{value:"auto",name:"Auto"},{value:"other-auto",name:"Auto"},{value:"auto",name:"Auto"},{value:"other",name:"Other"}];
    send({id:m.id,result:{sessionId:"test-session",configOptions:[{id:"model",name:"Model",category:"model",type:"select",currentValue:"auto",options}]}});
  } else if (m.method === "session/prompt") {
    if (m.params.prompt[0].text === "updates") {
      send({method:"session/update",params:{sessionId:"test-session",update:{sessionUpdate:"agent_thought_chunk",content:{type:"text",text:"thinking"}}}});
      send({method:"session/update",params:{sessionId:"test-session",update:{sessionUpdate:"tool_call",toolCallId:"tool-2",title:"Read",kind:"read",rawInput:{path:"a"}}}});
      send({method:"session/update",params:{sessionId:"test-session",update:{sessionUpdate:"tool_call_update",toolCallId:"tool-2",status:"completed",title:"Read note"}}});
      send({method:"session/update",params:{sessionId:"test-session",update:{sessionUpdate:"config_option_update",configOptions:[]}}});
      send({id:m.id,result:{stopReason:"end_turn"}});
      return;
    }
    if (m.params.prompt[0].text === "limit") {
      send({id:m.id,result:{stopReason:"max_tokens"}});
      return;
    }
    send({method:"session/update",params:{sessionId:"test-session",update:{sessionUpdate:"tool_call",toolCallId:"tool-1",title:"Run command",kind:"execute",rawInput:{command:"echo hello"}}}});
    send({id:900,method:"session/request_permission",params:{sessionId:"test-session",toolCall:{toolCallId:"tool-1"},options:[{optionId:"yes",name:"Allow",kind:"allow_once"},{optionId:"no",name:"Deny",kind:"reject_once"}]}});
    globalThis.promptId = m.id;
  } else if (m.id === 900) {
    const outcome = m.result.outcome.outcome;
    send({method:"session/update",params:{sessionId:"test-session",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:outcome}}}});
    send({id:globalThis.promptId,result:{stopReason:"end_turn"}});
  } else if (m.method === "session/set_config_option") send({id:m.id,result:{configOptions:[]}});
});
`;

it("waits for the ACP process to exit before closing", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gcv-acp-test-"));
  const path = join(directory, "agent.js");
  await writeFile(path, agent);
  const callbacks = { permission: vi.fn(), tool: vi.fn(), event: vi.fn(), models: vi.fn(), disconnected: vi.fn() };
  const session = new AcpSession(path, { workingDirectory: directory }, [], callbacks);
  try {
    await session.open();
    const pid = Number(await readFile(join(directory, "agent.pid"), "utf8"));
    expect(() => process.kill(pid, 0)).not.toThrow();
    await session.close();
    expect(() => process.kill(pid, 0)).toThrow();
  } finally {
    await session.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("handles ACP updates, stop reasons and cancellation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gcv-acp-test-"));
  const path = join(directory, "agent.js");
  await writeFile(path, agent);
  const event = vi.fn();
  const models = vi.fn();
  const session = new AcpSession(path, { workingDirectory: directory, fusionTier: "high" }, [], {
    permission: vi.fn(), tool: vi.fn(), event, models, disconnected: vi.fn(),
  });
  try {
    await session.open();
    await session.send("updates");
    expect(event).toHaveBeenCalledWith("test-session", expect.objectContaining({ type: "assistant.reasoning_delta" }));
    expect(event).toHaveBeenCalledWith("test-session", expect.objectContaining({
      type: "tool.execution_complete", data: { toolCallId: "tool-2", success: true },
    }));
    expect(models).toHaveBeenLastCalledWith([]);
    await expect(session.setModel("auto")).rejects.toThrow("does not advertise a model selector");
    await expect(session.send("limit")).rejects.toThrow("max_tokens");
    await session.abort();
  } finally {
    await session.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("resumes only when the ACP agent advertises session loading", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gcv-acp-test-"));
  const path = join(directory, "agent.js");
  await writeFile(path, agent);
  const callbacks = { permission: vi.fn(), tool: vi.fn(), event: vi.fn(), models: vi.fn(), disconnected: vi.fn() };
  const unsupported = new AcpSession(path, { workingDirectory: directory }, [], callbacks);
  const supported = new AcpSession(path, { workingDirectory: directory, model: "resume" }, [], callbacks);
  try {
    await expect(unsupported.open("saved")).rejects.toThrow("does not support resuming");
    await expect(supported.open("saved")).resolves.toBe("saved");
    expect(callbacks.models).toHaveBeenCalledWith([]);
  } finally {
    await unsupported.close();
    await supported.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("explains that ACP has not identified Fusion when it advertises only Auto", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gcv-acp-test-"));
  const path = join(directory, "agent.js");
  await writeFile(path, agent);
  const models = vi.fn();
  const session = new AcpSession(path, { workingDirectory: directory, model: "auto" }, [], {
    permission: vi.fn(), tool: vi.fn(), event: vi.fn(), models, disconnected: vi.fn(),
  });
  try {
    await session.open();
    expect(models).toHaveBeenCalledWith([expect.objectContaining({
      value: "auto",
      description: "Let Copilot pick the best model. ACP does not identify Fusion or show its tier.",
    })]);
  } finally {
    await session.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it("streams a synthetic ACP turn, requests permission, and exposes the advertised models", async () => {
  const directory = await mkdtemp(join(tmpdir(), "gcv-acp-test-"));
  const path = join(directory, "agent.js");
  await writeFile(path, agent);
  const permission = vi.fn(async () => ({ kind: "approved" as const }));
  const event = vi.fn();
  const models = vi.fn();
  const session = new AcpSession(path, { workingDirectory: directory }, [], {
    permission, tool: vi.fn(), event, models, disconnected: vi.fn(),
  });
  try {
    expect(await session.open()).toBe("test-session");
    expect(models).toHaveBeenCalledWith([
      expect.objectContaining({ value: "fusion", label: "Copilot Fusion", group: "fusion" }),
      expect.objectContaining({ value: "auto", label: "Auto (auto)" }),
      expect.objectContaining({ value: "other-auto", label: "Auto (other-auto)" }),
      expect.objectContaining({ value: "other", label: "Other" }),
    ]);
    await session.send("hello");
    expect(permission).toHaveBeenCalledWith(expect.objectContaining({
      serverName: "ACP agent", args: expect.objectContaining({ input: { command: "echo hello" } }),
    }));
    expect(event).toHaveBeenCalledWith("test-session", expect.objectContaining({
      type: "assistant.message_delta", data: expect.objectContaining({ deltaContent: "selected" }),
    }));
    expect(event).toHaveBeenCalledWith("test-session", expect.objectContaining({ type: "session.idle" }));
    await session.setModel("other");
  } finally {
    await session.close();
    await rm(directory, { recursive: true, force: true });
  }
});
