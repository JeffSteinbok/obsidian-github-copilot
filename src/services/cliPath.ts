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

function isExecutable(file: string): boolean {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return false;
    if (process.platform === "win32") return true;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Find the Copilot CLI. Apps launched from the Dock/Finder get a minimal PATH,
 * so well-known install locations are probed in addition to PATH.
 */
export function resolveCliPath(configured: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const explicit = configured.trim();
  if (explicit) {
    const expanded = explicit.startsWith("~") ? path.join(os.homedir(), explicit.slice(1)) : explicit;
    return path.isAbsolute(expanded) && (process.platform !== "win32" || /\.exe$/i.test(expanded)) &&
      isExecutable(expanded) ? expanded : undefined;
  }
  const name = process.platform === "win32" ? "copilot.exe" : "copilot";
  return [...pathEntries(env), ...commonBinDirs()].map((dir) => path.join(dir, name)).find(isExecutable);
}

export function resolveNodePath(configured: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const explicit = configured.trim();
  if (explicit) {
    const expanded = explicit.startsWith("~/") ? path.join(os.homedir(), explicit.slice(2)) : explicit;
    return path.isAbsolute(expanded) && (process.platform !== "win32" || /\.exe$/i.test(expanded)) &&
      isExecutable(expanded) ? expanded : undefined;
  }
  const windows = process.platform === "win32";
  const standardDirs = windows
    ? [env.ProgramFiles, env["ProgramFiles(x86)"]].flatMap((dir) => dir ? [path.join(dir, "nodejs")] : [])
    : [];
  const dirs = [...pathEntries(env), ...commonBinDirs(), ...standardDirs];
  return dirs.filter((dir) => path.isAbsolute(dir)).map((dir) => path.join(dir, windows ? "node.exe" : "node")).find(isExecutable);
}

/**
 * PATH for the CLI child process: the app's PATH plus common bin dirs, so MCP servers
 * launched through `npx`, `uvx`, `node`, etc. resolve the same way they do in a terminal.
 * Only affects the spawned process; nothing on disk is changed.
 */
export function buildChildEnvironment(env: NodeJS.ProcessEnv, cliPath: string): NodeJS.ProcessEnv {
  const result = { ...env };
  for (const key of Object.keys(result)) {
    if (key === "PATH" || (process.platform === "win32" && key.toLowerCase() === "path")) delete result[key];
  }
  const directories = new Set([...pathEntries(env), path.dirname(cliPath), ...commonBinDirs()]);
  return { ...result, PATH: [...directories].join(path.delimiter) };
}
