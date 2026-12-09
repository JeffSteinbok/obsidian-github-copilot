import * as fs from "fs";
import * as os from "os";
import * as path from "path";

function pathEntries(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const paths = platform === "win32" ? path.win32 : path.posix;
  const key = platform === "win32" ? Object.keys(env).find((name) => name.toLowerCase() === "path") : "PATH";
  return (key ? env[key] ?? "" : "").split(paths.delimiter).filter((dir) => paths.isAbsolute(dir));
}

/** Directories where the Copilot CLI and its helper tools commonly live on macOS/Linux/Windows. */
export function commonBinDirs(home = os.homedir(), platform = process.platform, env = process.env): string[] {
  if (platform === "win32") {
    const appData = env.APPDATA ?? path.win32.join(home, "AppData", "Roaming");
    const localAppData = env.LOCALAPPDATA ?? path.win32.join(home, "AppData", "Local");
    return [
      path.win32.join(localAppData, "Microsoft", "WinGet", "Links"),
      path.win32.join(localAppData, "Programs", "copilot"),
      path.win32.join(appData, "npm"),
      path.win32.join(home, ".local", "bin"),
    ];
  }
  return [
    path.posix.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.posix.join(home, ".npm-global", "bin"),
    path.posix.join(home, ".volta", "bin"),
    path.posix.join(home, "bin"),
    "/usr/bin",
    "/bin",
  ];
}

export type PathResolution = { path: string } |
  { problem: "missing" | "relative" | "not-file" | "not-executable" | "shim"; path?: string };

function inspect(file: string, cli: boolean, platform: NodeJS.Platform): PathResolution {
  const windows = platform === "win32";
  if (!(windows ? path.win32 : path.posix).isAbsolute(file)) return { problem: "relative", path: file };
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

function expand(file: string, platform: NodeJS.Platform): string {
  return /^~[\\/]/.test(file) ? (platform === "win32" ? path.win32 : path.posix).join(os.homedir(), file.slice(2)) : file;
}

function findExecutable(directories: string[], name: string, cli: boolean, platform: NodeJS.Platform): PathResolution {
  const paths = platform === "win32" ? path.win32 : path.posix;
  let problem: PathResolution = { problem: "missing" };
  for (const dir of new Set(directories)) {
    if (!paths.isAbsolute(dir)) continue;
    const result = inspect(paths.join(dir, name), cli, platform);
    if (!("problem" in result)) return result;
    if (result.problem !== "missing") problem = result;
  }
  return problem;
}

export function resolveCliPath(configured: string, env: NodeJS.ProcessEnv = process.env, platform = process.platform): PathResolution {
  const explicit = configured.trim();
  if (explicit) return inspect(expand(explicit, platform), true, platform);
  const dirs = [...pathEntries(env, platform), ...commonBinDirs(undefined, platform, env)];
  const windows = platform === "win32";
  const result = findExecutable(dirs, windows ? "copilot.exe" : "copilot", true, platform);
  if (windows && "problem" in result && result.problem === "missing") {
    for (const dir of dirs) {
      for (const name of ["copilot.cmd", "copilot.ps1"]) {
        const file = path.win32.join(dir, name);
        const candidate = inspect(file, true, platform);
        if ("problem" in candidate && candidate.problem === "shim") return candidate;
      }
    }
  }
  return result;
}

export function resolveNodePath(configured: string, env: NodeJS.ProcessEnv = process.env, platform = process.platform): PathResolution {
  const explicit = configured.trim();
  if (explicit) return inspect(expand(explicit, platform), false, platform);
  const windows = platform === "win32";
  const standardDirs = windows
    ? [env.ProgramFiles, env["ProgramFiles(x86)"]].flatMap((dir) => dir ? [path.win32.join(dir, "nodejs")] : [])
    : [];
  return findExecutable([...pathEntries(env, platform), ...commonBinDirs(undefined, platform, env), ...standardDirs], windows ? "node.exe" : "node", false, platform);
}

/**
 * PATH for the CLI child process: the app's PATH plus common bin dirs, so MCP servers
 * launched through `npx`, `uvx`, `node`, etc. resolve the same way they do in a terminal.
 * Only affects the spawned process; nothing on disk is changed.
 */
export function buildChildEnvironment(env: NodeJS.ProcessEnv, cliPath: string, nodePath: string, platform = process.platform): NodeJS.ProcessEnv {
  const paths = platform === "win32" ? path.win32 : path.posix;
  const result = { ...env };
  for (const key of Object.keys(result)) {
    if (key === "PATH" || (platform === "win32" && key.toLowerCase() === "path")) delete result[key];
  }
  const directories = new Set([paths.dirname(nodePath), ...pathEntries(env, platform), paths.dirname(cliPath), ...commonBinDirs(undefined, platform, env)]);
  return { ...result, PATH: [...directories].join(paths.delimiter) };
}
