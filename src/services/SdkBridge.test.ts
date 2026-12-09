// @vitest-environment node
import { SdkBridge } from "./SdkBridge";
import { Logger } from "./logger";

const callbacks = () => ({
  permission: vi.fn(async () => ({ kind: "approved" as const })),
  tool: vi.fn(async () => "mock vault result"),
  event: vi.fn(),
  failed: vi.fn(),
});
const launch = { cliPath: process.execPath };
const fixture = `
const readline = require("node:readline");
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  const request = JSON.parse(line);
  if (request.method === "connect") {
    send({kind:"reply", id:request.id, value:{version:"test", authenticated:true, catalog:{models:[]}}});
  } else if (request.method === "send") {
    send({kind:"call", id:1, method:"tool", args:["vault_read_note",{path:"Example.md"}]});
    input.once("line", (replyLine) => {
      const reply = JSON.parse(replyLine);
      send({kind:"event", sessionId:request.args[0], event:{type:"assistant.message", data:{content:reply.value}}});
      send({kind:"reply", id:request.id});
    });
  } else if (request.method === "abort") {
    process.exit(17);
  }
});
setTimeout(() => send({kind:"ready", nodeVersion:process.versions.node}), 25);
`;

afterEach(() => vi.unstubAllGlobals());

describe("standalone SDK host", () => {
  it("waits for readiness and relays callbacks and events across a real process", async () => {
    vi.stubGlobal("GCV_SDK_HOST", fixture);
    const handlers = callbacks();
    const bridge = new SdkBridge(process.execPath, process.env, handlers, new Logger(() => "off"));
    try {
      expect(await bridge.call("connect", launch)).toMatchObject({ version: "test", authenticated: true });
      await bridge.call("send", "test-session", "test prompt");
      expect(handlers.tool).toHaveBeenCalledWith("vault_read_note", { path: "Example.md" });
      expect(handlers.event).toHaveBeenCalledWith("test-session", {
        type: "assistant.message", data: { content: "mock vault result" },
      });
      expect(handlers.failed).not.toHaveBeenCalled();
    } finally {
      await bridge.terminate();
    }
  });

  it("logs a throwing event handler and still accepts the following reply", async () => {
    vi.stubGlobal("GCV_SDK_HOST", fixture);
    const handlers = callbacks();
    handlers.event.mockImplementationOnce(() => { throw new Error("Private event data"); });
    const logger = new Logger(() => "off");
    const log = vi.spyOn(logger, "log");
    const bridge = new SdkBridge(process.execPath, process.env, handlers, logger);
    try {
      await bridge.call("send", "test-session", "first prompt");
      await bridge.call("send", "test-session", "second prompt");
      expect(handlers.event).toHaveBeenCalledTimes(2);
      expect(handlers.failed).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith("warn", "event.handler-failed", { code: undefined });
    } finally {
      await bridge.terminate();
    }
  });

  it("rejects startup on an early failure without exposing stderr", async () => {
    vi.stubGlobal("GCV_SDK_HOST", `process.stderr.write("Error: Cannot find module private fixture"); process.exitCode = 17;`);
    const handlers = callbacks();
    const bridge = new SdkBridge(process.execPath, process.env, handlers, new Logger(() => "off"));
    try {
      await expect(bridge.call("connect", launch)).rejects.toMatchObject({ info: { kind: "node-invalid", exitCode: 17, hint: "module-not-found" } });
      expect(handlers.failed).toHaveBeenCalledTimes(1);
      expect(handlers.failed.mock.calls[0][0].message).not.toContain("private fixture");
    } finally {
      await bridge.terminate();
    }
  });

  it("rejects an in-flight request if a running host exits", async () => {
    vi.stubGlobal("GCV_SDK_HOST", fixture);
    const bridge = new SdkBridge(process.execPath, process.env, callbacks(), new Logger(() => "off"));
    try {
      await bridge.call("connect", launch);
      await expect(bridge.call("abort", "test-session")).rejects.toMatchObject({ info: { kind: "host-exited", exitCode: 17 } });
    } finally {
      await bridge.terminate();
    }
  });
});
