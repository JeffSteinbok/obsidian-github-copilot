// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Logger, type LogLevel } from "./logger";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "gcv-test-log-"));
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

it("honors threshold changes for both console and disk", () => {
  let level: LogLevel = "off";
  const logger = new Logger(() => level, directory);
  const current = join(directory, "copilot.log");
  logger.log("warn", "not-recorded");
  expect(existsSync(current)).toBe(false);
  level = "info";
  logger.log("debug", "not-recorded");
  logger.log("info", "connection.ready", { modelCount: 7 });
  expect(JSON.parse(readFileSync(current, "utf8"))).toMatchObject({ event: "connection.ready", modelCount: 7 });
  expect(console.debug).not.toHaveBeenCalled();
  expect(console.info).toHaveBeenCalledTimes(1);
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
