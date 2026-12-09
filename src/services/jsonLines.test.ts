// @vitest-environment node
import { PassThrough, Readable, Writable } from "node:stream";
import { readJsonLines, writeJsonLine } from "./jsonLines";

it("decodes fragmented and coalesced JSON frames in order", async () => {
  const input = new PassThrough();
  const received = vi.fn();
  const fail = vi.fn();
  readJsonLines(input, received, fail);
  input.write('{"value":');
  input.write('1}\n{"value":2}\n');
  input.end();
  await new Promise<void>((resolve) => input.once("end", resolve));
  expect(received.mock.calls).toEqual([[{ value: 1 }], [{ value: 2 }]]);
  expect(fail).not.toHaveBeenCalled();
});

it.each([
  ['{"unfinished":', /Incomplete message/],
  ["not-json\n", /Invalid message/],
  ["x".repeat(8 * 1024 * 1024 + 1), /Invalid message/],
])("rejects malformed or oversized input", async (input, message) => {
  const fail = vi.fn();
  const stream = Readable.from([input]);
  readJsonLines(stream, vi.fn(), fail);
  await new Promise<void>((resolve) => stream.once("end", resolve));
  expect(fail).toHaveBeenCalledOnce();
  expect(fail.mock.calls[0][0].message).toMatch(message);
});

it("writes JSON lines and rejects oversized outbound messages", () => {
  let written = "";
  const output = new Writable({ write(chunk, _encoding, callback) { written += chunk.toString(); callback(); } });
  const fail = vi.fn();
  writeJsonLine(output, { value: 1 }, fail);
  expect(written).toBe('{"value":1}\n');
  writeJsonLine(output, { value: "x".repeat(8 * 1024 * 1024) }, fail);
  expect(fail).toHaveBeenCalledOnce();
  expect(written).toBe('{"value":1}\n');
});

it("reports a synchronous write failure before handing off any data", () => {
  const output = new PassThrough();
  const error = new Error("stream unavailable");
  vi.spyOn(output, "write").mockImplementation(() => { throw error; });
  const fail = vi.fn();
  writeJsonLine(output, { value: 1 }, fail);
  expect(fail).toHaveBeenCalledExactlyOnceWith(error);
  expect(output.read()).toBeNull();
});

it("rejects a backlogged queue even for a small frame", () => {
  const output = new Writable({ write() {} });
  output.write(Buffer.alloc(8 * 1024 * 1024 + 1));
  const queued = output.writableLength;
  const fail = vi.fn();
  writeJsonLine(output, { value: 1 }, fail);
  expect(fail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining("queue") }));
  expect(output.writableLength).toBe(queued);
  output.destroy();
});

it("ignores subsequent frames once the incoming stream contains invalid JSON", async () => {
  const input = new PassThrough();
  const receive = vi.fn();
  const fail = vi.fn();
  readJsonLines(input, receive, fail);
  input.write("invalid\n");
  input.write('{"value":2}\n');
  input.end();
  await new Promise<void>((resolve) => input.once("end", resolve));
  expect(fail).toHaveBeenCalledOnce();
  expect(receive).not.toHaveBeenCalled();
});

it("rejects a complete oversized frame before parsing it", () => {
  const input = new PassThrough();
  const receive = vi.fn();
  const fail = vi.fn();
  readJsonLines(input, receive, fail);
  input.end(JSON.stringify("x".repeat(8 * 1024 * 1024)) + "\n");
  expect(fail).toHaveBeenCalledOnce();
  expect(receive).not.toHaveBeenCalled();
});

it("converts a non-Error stream failure into an Error", () => {
  const output = new PassThrough();
  vi.spyOn(output, "write").mockImplementation(() => { throw "write failed"; });
  const fail = vi.fn();
  writeJsonLine(output, { value: 1 }, fail);
  expect(fail).toHaveBeenCalledExactlyOnceWith(new Error("Could not write to the SDK host transport."));
});
