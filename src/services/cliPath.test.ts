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
  expect(resolveCliPath("", { PATH: `relative${delimiter}${directory}` })).toEqual({ path: executable });
  expect(resolveCliPath("relative/copilot", { PATH: directory })).toMatchObject({ problem: "relative" });
  expect(resolveCliPath(executable, {})).toEqual({ path: executable });
});

it("rejects a missing configured CLI or Node executable", () => {
  expect(resolveCliPath(join(directory, "missing"), {})).toMatchObject({ problem: "missing" });
  expect(resolveNodePath(join(directory, "missing"), {})).toMatchObject({ problem: "missing" });
  expect(resolveNodePath(process.execPath, {})).toEqual({ path: process.execPath });
});

it("builds a child PATH with absolute entries and the CLI directory", () => {
  const env = { PATH: `relative${delimiter}${directory}`, TEST_VALUE: "kept" };
  const cliDirectory = join(directory, "cli");
  const result = buildChildEnvironment(env, join(cliDirectory, "copilot"), join(directory, "node", "bin", "node"));
  const dirs = result.PATH!.split(delimiter);
  expect(dirs[0]).toBe(join(directory, "node", "bin"));
  expect(dirs).toContain(directory);
  expect(dirs).toContain(cliDirectory);
  expect(dirs).not.toContain("relative");
  expect(result.TEST_VALUE).toBe("kept");
  expect(env.PATH).toBe(`relative${delimiter}${directory}`);
});

it("distinguishes directories, non-executable CLI files, and JS entry points", async () => {
  const cli = join(directory, "copilot");
  const js = join(directory, "copilot.js");
  await writeFile(cli, "", { mode: 0o644 });
  await writeFile(js, "", { mode: 0o644 });
  expect(resolveCliPath(directory)).toMatchObject({ problem: "not-file" });
  expect(resolveCliPath(cli)).toMatchObject({ problem: "not-executable" });
  expect(resolveCliPath(js)).toEqual({ path: js });
});

it.each([".cmd", ".ps1"])("finds a Windows %s shim without accepting it as an executable", async (extension) => {
  const cli = join(directory, `copilot${extension}`);
  await writeFile(cli, "");
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    expect(resolveCliPath(cli)).toEqual({ problem: "shim", path: cli });
    expect(resolveCliPath("", { Path: directory })).toEqual({ problem: "shim", path: cli });
    expect(resolveNodePath("node.exe")).toMatchObject({ problem: "relative" });
  } finally {
    Object.defineProperty(process, "platform", platform!);
  }
});
