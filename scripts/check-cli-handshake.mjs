import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout } from "node:timers/promises";
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";

const [, , cli, transcript] = process.argv;
if (cli === "--pinned-version") {
  const manifest = new URL("../node_modules/@microsoft/copilot-sdk/package.json", import.meta.url);
  const { copilotCliVersion } = JSON.parse(await readFile(manifest, "utf8"));
  assert.match(copilotCliVersion, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  console.log(copilotCliVersion);
} else {
  assert.ok(cli, "Pass the Copilot executable or npm-loader.js path.");
  await checkHandshake(resolve(cli), transcript && resolve(transcript));
}

async function checkHandshake(cliPath, transcriptPath) {
  const home = await mkdtemp(join(tmpdir(), "gcv-cli-handshake-"));
  const timeout = new AbortController();
  const proxy = fileURLToPath(new URL("../test/fixtures/fake-copilot-cli.js", import.meta.url));
  const launcher = transcriptPath ? { path: process.execPath, args: [proxy, "--proxy", cliPath] }
    : /\.js$/i.test(cliPath) ? { path: process.execPath, args: [cliPath] } : { path: cliPath };
  // Start with an empty home and pass only the environment needed to spawn the CLI.
  const { PATH, SystemRoot, WINDIR } = process.env;
  const env = {
    PATH, SystemRoot, WINDIR, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_CACHE_HOME: home, GIT_CONFIG_NOSYSTEM: "1",
    ...(transcriptPath ? { FAKE_CLI_TRANSCRIPT: transcriptPath } : {}),
  };
  const client = new CopilotClient({
    mode: "coding-agent",
    observability: { logLevel: "none" },
    runtime: RuntimeConnection.forSpawnedStdio({ ...launcher, workingDirectory: home, env }),
  });
  try {
    await Promise.race([
      (async () => {
        await client.start();
        const [status, auth] = await Promise.all([client.getStatus(), client.getAuthStatus()]);
        assert.ok(status.version, "status.get did not return a CLI version.");
        assert.equal(status.protocolVersion, 4);
        assert.equal(auth.isAuthenticated, false);
        console.log(`CLI ${status.version} accepted protocol ${status.protocolVersion} and reported signed out.`);
        await client.stop();
      })(),
      setTimeout(30_000, undefined, { signal: timeout.signal }).then(() => {
        throw new Error("The signed-out CLI handshake timed out.");
      }),
    ]);
  } finally {
    timeout.abort();
    try {
      await client.forceStop();
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }
}
