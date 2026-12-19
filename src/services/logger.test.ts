// @vitest-environment node
import { Logger, type LogLevel } from "./logger";

beforeEach(() => {
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("filters both console and recent entries by level and clears when off", () => {
  let level: LogLevel = "info";
  const logger = new Logger(() => level);
  logger.log("debug", "connection.start");
  logger.log("info", "connection.ready", { modelCount: 7 });
  logger.log("warn", "session.close-failed");
  logger.log("error", "error.connection", { kind: "unknown" });
  expect(console.debug).not.toHaveBeenCalled();
  expect(console.info).not.toHaveBeenCalled();
  expect(console.warn).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledOnce();
  expect(logger.recent().split("\n").map((line) => JSON.parse(line).event)).toEqual([
    "connection.ready", "session.close-failed", "error.connection",
  ]);
  level = "error";
  logger.log("warn", "session.close-failed");
  expect(console.warn).not.toHaveBeenCalled();
  level = "debug";
  logger.log("debug", "connection.start");
  logger.log("info", "connection.ready");
  logger.log("warn", "session.close-failed");
  expect(console.debug).toHaveBeenCalledOnce();
  expect(console.info).toHaveBeenCalledOnce();
  expect(console.warn).toHaveBeenCalledOnce();
  level = "off";
  logger.log("error", "error.connection");
  expect(logger.recent()).toBe("");
  expect(console.error).toHaveBeenCalledOnce();
  level = "info";
  expect(logger.recent()).toBe("");
});

it("evicts old entries and bounds console output per minute", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  const logger = new Logger(() => "debug");
  for (let index = 0; index < 205; index++) logger.log("info", "connection.ready", { modelCount: index });
  const entries = logger.recent().split("\n").map((line) => JSON.parse(line));
  expect(entries).toHaveLength(200);
  expect(entries[0].modelCount).toBe(5);
  expect(entries[199].modelCount).toBe(204);
  expect(logger.recent().length).toBeLessThanOrEqual(64 * 1024);
  expect(console.info).toHaveBeenCalledTimes(200);
  vi.advanceTimersByTime(60_000);
  logger.log("info", "connection.ready");
  expect(console.info).toHaveBeenCalledTimes(201);
});

it("rejects unrecognized events and metadata for both output sinks", () => {
  const logger = new Logger(() => "debug");
  logger.log("debug", "private prompt");
  logger.log("debug", "host.transport-failed", {
    boundary: "/private/note.md", code: "secret-token", nodeVersion: "1.2.3",
    prompt: "private prompt", path: "/private/note.md", ready: true,
  });
  const text = logger.recent();
  expect(JSON.parse(text)).toMatchObject({ event: "host.transport-failed", nodeVersion: "1.2.3", ready: true });
  expect(text).not.toMatch(/private|secret|boundary|code|prompt|path/);
  expect(console.debug).toHaveBeenCalledOnce();
  expect(console.debug).toHaveBeenCalledWith(`[GitHub Copilot Vault Agent] ${text}`);
});
