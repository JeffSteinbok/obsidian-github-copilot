import type { Readable, Writable } from "node:stream";

const MAX_FRAME_CHARS = 8 * 1024 * 1024;

export function readJsonLines(
  input: Readable, receive: (message: unknown) => void, fail: (error: Error) => void,
): void {
  let remainder = "";
  let failed = false;
  input.setEncoding("utf8").on("data", (chunk: string) => {
    if (failed) return;
    let start = 0;
    try {
      for (let end = chunk.indexOf("\n"); end !== -1; end = chunk.indexOf("\n", start)) {
        const line = remainder + chunk.slice(start, end);
        if (line.length > MAX_FRAME_CHARS) throw new Error("Frame is too large");
        remainder = "";
        start = end + 1;
        receive(JSON.parse(line) as unknown);
      }
      remainder += chunk.slice(start);
      if (remainder.length > MAX_FRAME_CHARS) throw new Error("Frame is too large");
    } catch {
      failed = true;
      fail(new Error("Invalid message on the SDK host transport."));
    }
  });
  input.once("end", () => {
    if (!failed && remainder.length) fail(new Error("Incomplete message on the SDK host transport."));
  });
  input.on("error", fail);
}

export function writeJsonLine(output: Writable, message: object, fail: (error: Error) => void): void {
  try {
    const line = JSON.stringify(message);
    if (line.length > MAX_FRAME_CHARS || output.writableLength > MAX_FRAME_CHARS) {
      fail(new Error("Message or queue exceeds the SDK host transport limit."));
      return;
    }
    // The stream's error listener owns async failures; the write can also throw synchronously.
    output.write(`${line}\n`);
  } catch (error) {
    fail(error instanceof Error ? error : new Error("Could not write to the SDK host transport."));
  }
}
