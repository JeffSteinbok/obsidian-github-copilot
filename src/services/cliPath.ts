import * as fs from "fs";
import * as os from "os";
import * as path from "path";

function pathEntries(env: NodeJS.ProcessEnv): string[] {
  const key = process.platform === "win32" ? Object.keys(env).find((name) => name.toLowerCase() === "path") : "PATH";
  return (key ? env[key] ?? "" : "").split(path.delimiter).filter((dir) => path.isAbsolute(dir));
}

/** Directories where the Copilot CLI and its helper tools commonly live on macOS/Linux/Windows. */
export function commonBinDirs(home = os.homedir(), platform = process.platform): string[] {
  if (platform === "win32") {
    const appData = process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
    const localAppData = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
    return [
      path.join(localAppData, "Microsoft", "WinGet", "Links"),
      path.join(localAppData, "Programs", "copilot"),
      path.join(appData, "npm"),
      path.join(home, ".local", "bin"),
    ];
  }
  return [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, ".npm-global", "bin"),
    path.join(home, ".volta", "bin"),
    path.join(home, "bin"),
    "/usr/bin",
    "/bin",
  ];
}

export type PathResolution = { path: string } |
  { problem: "missing" | "relative" | "not-file" | "not-executable" | "shim"; path?: string };

function inspect(file: string, cli: boolean): PathResolution {
  if (!path.isAbsolute(file)) return { problem: "relative", path: file };
  const windows = process.platform === "win32";
  const js = cli && /\.js$/i.test(file);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    return { problem: error instanceof Error && "code" in error && error.code === "EACCES" ? "not-executable" : "missing", path: file };
  }
  if (!stat.isFile()) return { problem: "not-file", path: file };
  if (windows && cli && /\.(cmd|ps1)$/i.test(file)) return { problem: "shim", path: file };
  if (js) return { path: file };
  try {
    if (windows && !/\.exe$/i.test(file)) return { problem: "not-executable", path: file };
    if (!windows) fs.accessSync(file, fs.constants.X_OK);
    return { path: file };
  } catch {
    return { problem: "not-executable", path: file };
  }
}

function expand(file: string): string {
  return /^~[\\/]/.test(file) ? path.join(os.homedir(), file.slice(2)) : file;
}

function findExecutable(directories: string[], name: string, cli: boolean): PathResolution {
  let problem: PathResolution = { problem: "missing" };
  for (const dir of new Set(directories)) {
    if (!path.isAbsolute(dir)) continue;
    const result = inspect(path.join(dir, name), cli);
    if (!("problem" in result)) return result;
    if (result.problem !== "missing") problem = result;
  }
  return problem;
}

export function resolveCliPath(configured: string, env: NodeJS.ProcessEnv = process.env): PathResolution {
  const explicit = configured.trim();
  if (explicit) return inspect(expand(explicit), true);
  const dirs = [...pathEntries(env), ...commonBinDirs()];
  const windows = process.platform === "win32";
  const result = findExecutable(dirs, windows ? "copilot.exe" : "copilot", true);
  if (windows && "problem" in result && result.problem === "missing") {
    for (const dir of dirs) {
      for (const name of ["copilot.cmd", "copilot.ps1"]) {
        const file = path.join(dir, name);
        const candidate = inspect(file, true);
        if ("problem" in candidate && candidate.problem === "shim") return candidate;
      }
    }
  }
  return result;
}

export function resolveNodePath(configured: string, env: NodeJS.ProcessEnv = process.env): PathResolution {
  const explicit = configured.trim();
  if (explicit) return inspect(expand(explicit), false);
  const windows = process.platform === "win32";
  const standardDirs = windows
    ? [env.ProgramFiles, env["ProgramFiles(x86)"]].flatMap((dir) => dir ? [path.join(dir, "nodejs")] : [])
    : [];
  return findExecutable([...pathEntries(env), ...commonBinDirs(), ...standardDirs], windows ? "node.exe" : "node", false);
}

/**
 * PATH for the CLI child process: the app's PATH plus common bin dirs, so MCP servers
 * launched through `npx`, `uvx`, `node`, etc. resolve the same way they do in a terminal.
 * Only affects the spawned process; nothing on disk is changed.
 */
export function buildChildEnvironment(env: NodeJS.ProcessEnv, cliPath: string, nodePath: string): NodeJS.ProcessEnv {
  const result = { ...env };
  for (const key of Object.keys(result)) {
    if (key === "PATH" || (process.platform === "win32" && key.toLowerCase() === "path")) delete result[key];
  }
  const directories = new Set([path.dirname(nodePath), ...pathEntries(env), path.dirname(cliPath), ...commonBinDirs()]);
  return { ...result, PATH: [...directories].join(path.delimiter) };
}
