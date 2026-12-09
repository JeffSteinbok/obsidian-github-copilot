// @vitest-environment node
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { PassThrough } from "node:stream";
import { Logger } from "./logger";
import { SdkBridge } from "./SdkBridge";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

function setup() {
  vi.stubGlobal("GCV_SDK_HOST", "// SDK host transport fixture");
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
  });
  child.stdin.once("finish", () => child.emit("close", 0, null));
  const mockedSpawn = vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
  const handlers = {
    permission: vi.fn(async () => ({ kind: "approved" as const })),
    tool: vi.fn(),
    event: vi.fn(),
    failed: vi.fn(),
  };
  const bridge = new SdkBridge(process.execPath, process.env, handlers, new Logger(() => "off"));
  const script = (mockedSpawn.mock.lastCall![1] as string[])[0];
  const incoming = (message: object) => child.stdout.write(JSON.stringify(message) + "\n");
  const ready = () => incoming({ kind: "ready", nodeVersion: "24.15.0" });
  return { bridge, child, handlers, script, incoming, ready };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("removes the temporary host script and directory after a spawn failure", async () => {
  const { bridge, child, handlers, script } = setup();
  try {
    expect(existsSync(script)).toBe(true);
    const connect = bridge.call("connect", { cliPath: "fixture" });
    child.emit("error", Object.assign(new Error("Executable missing"), { code: "ENOENT" }));
    await expect(connect).rejects.toMatchObject({ info: { kind: "node-not-found", phase: "spawn" } });
    expect(handlers.failed).toHaveBeenCalledOnce();
  } finally {
    await bridge.terminate();
  }
  expect(existsSync(dirname(script))).toBe(false);
});

it("rejects a malformed handshake without accepting queued requests", async () => {
  const { bridge, child, handlers, incoming } = setup();
  try {
    const connect = bridge.call("connect", { cliPath: "fixture" });
    incoming({ kind: "ready", nodeVersion: "invalid" });
    await expect(connect).rejects.toMatchObject({ info: { kind: "node-invalid" } });
    expect(child.stdin.read()).toBeNull();
    expect(handlers.failed).toHaveBeenCalledOnce();
  } finally {
    await bridge.terminate();
  }
});

it.each(["stdin", "stdout", "write"] as const)("rejects pending work after a %s failure", async (boundary) => {
  const { bridge, child, handlers, ready } = setup();
  try {
    ready();
    if (boundary === "write") {
      vi.spyOn(child.stdin, "write").mockImplementationOnce(() => { throw new Error("Write failed"); });
    }
    const sending = bridge.call("send", "session", "Question");
    const rejection = expect(sending).rejects.toMatchObject({ info: { kind: "host-exited" } });
    if (boundary !== "write") {
      const [frame] = await new Promise<Buffer[]>((resolve) => child.stdin.once("data", (...chunks) => resolve(chunks)));
      expect(JSON.parse(frame.toString())).toMatchObject({ method: "send" });
      child[boundary].emit("error", new Error("Transport failed"));
    }
    await rejection;
    await expect(bridge.call("send", "session", "Later")).rejects.toThrow(/process is closed/);
    expect(handlers.failed).toHaveBeenCalledOnce();
  } finally {
    await bridge.terminate();
  }
});

it("returns a callback rejection to the host while keeping the bridge open", async () => {
  const { bridge, child, handlers, incoming, ready } = setup();
  try {
    ready();
    handlers.permission.mockRejectedValueOnce(new Error("Approval unavailable"));
    const frame = new Promise<string>((resolve) => child.stdin.once("data", (chunk: Buffer) => resolve(chunk.toString())));
    incoming({ kind: "call", id: 12, method: "permission", args: [{ kind: "write", fileName: "note.md" }] });
    expect(JSON.parse(await frame)).toEqual({ kind: "reply", id: 12, error: "Approval unavailable" });
    expect(bridge.canStop).toBe(true);
    expect(handlers.failed).not.toHaveBeenCalled();
  } finally {
    await bridge.terminate();
  }
});
