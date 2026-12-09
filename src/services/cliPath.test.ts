// @vitest-environment node
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { buildChildEnvironment, resolveCliPath, resolveNodePath } from "./cliPath";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "gcv-path-test-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

it("detects the CLI from absolute PATH entries and ignores relative entries", async () => {
  const executable = join(directory, process.platform === "win32" ? "copilot.exe" : "copilot");
  await writeFile(executable, "");
  await chmod(executable, 0o755);
  expect(resolveCliPath("", { PATH: `relative${delimiter}${directory}` })).toBe(executable);
  expect(resolveCliPath("relative/copilot", { PATH: directory })).toBeUndefined();
  expect(resolveCliPath(executable, {})).toBe(executable);
});

it("rejects a missing configured CLI or Node executable", () => {
  expect(resolveCliPath(join(directory, "missing"), {})).toBeUndefined();
  expect(resolveNodePath(join(directory, "missing"), {})).toBeUndefined();
  expect(resolveNodePath(process.execPath, {})).toBe(process.execPath);
});

it("builds a child PATH with absolute entries and the CLI directory", () => {
  const env = { PATH: `relative${delimiter}${directory}`, TEST_VALUE: "kept" };
  const cliDirectory = join(directory, "cli");
  const result = buildChildEnvironment(env, join(cliDirectory, "copilot"));
  const dirs = result.PATH!.split(delimiter);
  expect(dirs).toContain(directory);
  expect(dirs).toContain(cliDirectory);
  expect(dirs).not.toContain("relative");
  expect(result.TEST_VALUE).toBe("kept");
  expect(env.PATH).toBe(`relative${delimiter}${directory}`);
});
