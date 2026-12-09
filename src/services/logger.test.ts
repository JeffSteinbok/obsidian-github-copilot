// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Logger, type LogLevel } from "./logger";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "gcv-test-log-"));
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

it("honors threshold changes for both console and disk", () => {
  let level: LogLevel = "off";
  const logger = new Logger(() => level, directory);
  const current = join(directory, "copilot.log");
  logger.log("error", "logging.disabled");
  expect(existsSync(current)).toBe(false);
  expect(console.error).not.toHaveBeenCalled();
  level = "info";
  logger.log("debug", "not-recorded");
  logger.log("info", "connection.ready", { modelCount: 7 });
  logger.log("warn", "connection.retry");
  logger.log("error", "connection.failed");
  const entries = readFileSync(current, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
  expect(entries).toMatchObject([
    { event: "connection.ready", modelCount: 7 },
    { event: "connection.retry" },
    { event: "connection.failed" },
  ]);
  expect(console.debug).not.toHaveBeenCalled();
  expect(console.info).not.toHaveBeenCalled();
  expect(console.warn).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining("connection.failed"));
  level = "debug";
  logger.log("debug", "connection.trace");
  logger.log("info", "connection.ready");
  logger.log("warn", "connection.retry");
  expect(console.debug).toHaveBeenCalledWith(expect.stringContaining("connection.trace"));
  expect(console.debug).toHaveBeenCalledWith(expect.stringContaining("connection.ready"));
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("connection.retry"));
});

it("warns about a log write failure once per failure period in debug mode", () => {
  let level: LogLevel = "info";
  const logger = new Logger(() => level, directory);
  const current = join(directory, "copilot.log");
  rmSync(directory, { recursive: true });
  writeFileSync(directory, "");
  logger.log("info", "write.failed");
  expect(console.warn).not.toHaveBeenCalled();
  level = "debug";
  logger.log("info", "write.failed");
  logger.log("info", "write.failed");
  expect(console.warn).toHaveBeenCalledExactlyOnceWith("[GitHub Copilot Vault Agent] Could not write the local diagnostic log.");
  rmSync(directory);
  logger.log("info", "write.succeeded");
  expect(existsSync(current)).toBe(true);
  rmSync(directory, { recursive: true });
  writeFileSync(directory, "");
  logger.log("info", "write.failed");
  expect(console.warn).toHaveBeenCalledTimes(2);
});

it("keeps at most two log files limited by UTF-8 bytes", () => {
  const logger = new Logger(() => "debug", directory);
  const sample = "é".repeat(450_000);
  for (let index = 0; index < 4; index++) logger.log("debug", "fixture", { sample, index });
  const files = readdirSync(directory).sort();
  expect(files).toEqual(["copilot.log", "copilot.previous.log"]);
  for (const file of files) expect(statSync(join(directory, file)).size).toBeLessThanOrEqual(1024 * 1024);
  expect(JSON.parse(readFileSync(join(directory, "copilot.previous.log"), "utf8")).index).toBe(2);
});
