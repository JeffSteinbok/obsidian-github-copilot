import { join } from "node:path";
import manifest from "../../manifest.json" with { type: "json" };

if (process.env.FAKE_CLI_SCENARIO !== "contract" || !process.env.FAKE_LOG) {
  throw new Error("Run node test/obsidian/run.mjs to stage the isolated vault and fake CLI.");
}

export const config = {
  runner: "local",
  framework: "mocha",
  specs: ["./smoke.e2e.mjs", ...(process.env.REAL_CLI ? ["./real-cli.e2e.mjs"] : [])],
  services: ["obsidian"],
  cacheDir: process.env.OBSIDIAN_CACHE,
  maxInstances: 1,
  capabilities: [...new Set(["1.15.1", manifest.minAppVersion])].map((version) => ({
    browserName: "obsidian",
    browserVersion: version,
    "goog:chromeOptions": { args: ["--use-mock-keychain", "--password-store=basic"] },
    "wdio:obsidianOptions": {
      installerVersion: version,
      plugins: [join(process.env.HOME, manifest.id)],
      vault: join(process.env.HOME, "vault"),
    },
  })),
  logLevel: "warn",
  waitforTimeout: 20_000,
  mochaOpts: { timeout: 90_000 },
};
