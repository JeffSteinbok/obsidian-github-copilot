import * as fs from "fs";
import * as os from "os";
import * as path from "path";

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
    return isExecutable(expanded) ? expanded : undefined;
  }
  const names = process.platform === "win32" ? ["copilot.exe", "copilot.cmd", "copilot"] : ["copilot"];
  const pathDirs = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of [...commonBinDirs(), ...pathDirs]) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return undefined;
}

/**
 * PATH for the CLI child process: the app's PATH plus common bin dirs, so MCP servers
 * launched through `npx`, `uvx`, `node`, etc. resolve the same way they do in a terminal.
 * Only affects the spawned process; nothing on disk is changed.
 */
export function buildChildPath(env: NodeJS.ProcessEnv = process.env, cliPath?: string): string {
  const parts = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const extra = [...(cliPath ? [path.dirname(cliPath)] : []), ...commonBinDirs()];
  for (const dir of extra) if (!parts.includes(dir)) parts.push(dir);
  return parts.join(path.delimiter);
}
