// @vitest-environment node
import * as fs from "fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { buildChildEnvironment, commonBinDirs, resolveCliPath, resolveNodePath } from "./cliPath";

vi.mock("fs", { spy: true });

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

it("discovers Node from absolute PATH entries", async () => {
  const node = join(directory, process.platform === "win32" ? "node.exe" : "node");
  await writeFile(node, "", { mode: 0o755 });
  await chmod(node, 0o755);
  expect(resolveNodePath("", { PATH: `relative${delimiter}${directory}` })).toEqual({ path: node });
});

it.skipIf(process.platform !== "win32")("discovers Node in Windows Program Files and falls back to Program Files (x86)", async () => {
  const programFiles = join(directory, "Program Files");
  const programFilesX86 = join(directory, "Program Files (x86)");
  const first = join(programFiles, "nodejs", "node.exe");
  const second = join(programFilesX86, "nodejs", "node.exe");
  await mkdir(join(programFiles, "nodejs"), { recursive: true });
  await mkdir(join(programFilesX86, "nodejs"), { recursive: true });
  await writeFile(first, "");
  await writeFile(second, "");
  const { statSync } = await vi.importActual<typeof import("fs")>("fs");
  const stat = vi.spyOn(fs, "statSync").mockImplementation((file) => {
    if (file === first || file === second) return statSync(file);
    throw Object.assign(new Error("Missing file"), { code: "ENOENT" });
  });
  try {
    const env = { PATH: "", APPDATA: directory, LOCALAPPDATA: directory, ProgramFiles: programFiles, "ProgramFiles(x86)": programFilesX86 };
    expect(resolveNodePath("", env)).toEqual({ path: first });
    await rm(first);
    expect(resolveNodePath("", env)).toEqual({ path: second });
  } finally {
    stat.mockRestore();
  }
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

it.each([".cmd", ".ps1"])("finds a Windows %s shim without accepting it as an executable", (extension) => {
  const directory = "C:\\Copilot";
  const cli = `${directory}\\copilot${extension}`;
  const stat = vi.spyOn(fs, "statSync").mockImplementation((file) => {
    if (file === cli) return { isFile: () => true } as fs.Stats;
    throw Object.assign(new Error("Missing file"), { code: "ENOENT" });
  });
  try {
    expect(resolveCliPath(cli, {}, "win32")).toEqual({ problem: "shim", path: cli });
    expect(resolveCliPath("", { Path: directory }, "win32")).toEqual({ problem: "shim", path: cli });
    expect(resolveNodePath("node.exe", {}, "win32")).toMatchObject({ problem: "relative" });
  } finally {
    stat.mockRestore();
  }
});

it("uses the supplied Windows environment and path rules for the child PATH", () => {
  const env = { Path: "relative;C:\\Tools", APPDATA: "D:\\Roaming", LOCALAPPDATA: "D:\\Local" };
  expect(commonBinDirs("C:\\Home", "win32", env)).toEqual([
    "D:\\Local\\Microsoft\\WinGet\\Links",
    "D:\\Local\\Programs\\copilot",
    "D:\\Roaming\\npm",
    "C:\\Home\\.local\\bin",
  ]);
  const child = buildChildEnvironment(env, "C:\\Copilot\\copilot.exe", "C:\\Node\\node.exe", "win32");
  expect(child.Path).toBeUndefined();
  expect(child.PATH?.split(";").slice(0, 3)).toEqual(["C:\\Node", "C:\\Tools", "C:\\Copilot"]);
  expect(env.Path).toBe("relative;C:\\Tools");
});
