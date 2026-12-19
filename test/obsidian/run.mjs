// From the repository root after npm run build: node test/obsidian/run.mjs [path/to/@github/copilot/npm-loader.js]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import manifest from "../../manifest-beta.json" with { type: "json" };
import sdk from "../../node_modules/@microsoft/copilot-sdk/package.json" with { type: "json" };

const cli = process.argv[2] && resolve(process.argv[2]);
if (cli) {
  const pkg = JSON.parse(readFileSync(join(dirname(cli), "package.json"), "utf8"));
  assert.equal(pkg.name, "@github/copilot");
  assert.equal(pkg.version, sdk.copilotCliVersion);
}

const home = mkdtempSync(join(tmpdir(), "obsidian-smoke-"));
try {
  // Stage only the release files, with BRAT's beta manifest substitution.
  const plugin = join(home, manifest.id);
  mkdirSync(plugin);
  copyFileSync("manifest-beta.json", join(plugin, "manifest.json"));
  for (const asset of ["main.js", "styles.css"]) copyFileSync(asset, join(plugin, asset));

  const vault = join(home, "vault");
  mkdirSync(vault);
  writeFileSync(join(vault, "fixture.md"), randomUUID());

  execFileSync(process.execPath, ["node_modules/@wdio/cli/bin/wdio.js", "run", "test/obsidian/wdio.conf.mjs"], {
    stdio: "inherit",
    env: {
      PATH: process.env.PATH,
      DISPLAY: process.env.DISPLAY,
      XAUTHORITY: process.env.XAUTHORITY,
      HOME: home,
      ...(process.platform === "win32" && {
        USERPROFILE: home,
        APPDATA: join(home, "AppData", "Roaming"),
        LOCALAPPDATA: join(home, "AppData", "Local"),
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
        ComSpec: process.env.ComSpec,
        PATHEXT: process.env.PATHEXT,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
      }),
      REAL_CLI: cli,
      COPILOT_HOME: join(home, "copilot"),
      OBSIDIAN_CACHE: join(homedir(), ".cache", "obsidian-smoke"),
      FAKE_CLI_SCENARIO: "contract",
      FAKE_LOG: join(home, "cli.log"),
    },
  });
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
