import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { diff } from "node:util";
import { fileURLToPath } from "node:url";
import { setTimeout } from "node:timers/promises";
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";
import { signedOutEnvironment } from "../test/fixtures/signed-out.cjs";

if (import.meta.main) await main();

async function pinnedVersion() {
  const manifest = new URL("../node_modules/@microsoft/copilot-sdk/package.json", import.meta.url);
  const { copilotCliVersion } = JSON.parse(await readFile(manifest, "utf8"));
  assert.match(copilotCliVersion, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  return copilotCliVersion;
}

async function main() {
  const [, , cli, transcript] = process.argv;
  if (cli === "--pinned-version") {
    console.log(await pinnedVersion());
    return;
  }
  assert.ok(cli, "Pass the Copilot executable or npm-loader.js path.");
  const pin = transcript === "--compare-pinned" ? await pinnedVersion() : undefined;
  const home = await mkdtemp(join(tmpdir(), "gcv-cli-handshake-"));
  const compare = transcript === "--compare" || pin !== undefined;
  const recording = compare ? join(home, "actual.jsonl") : transcript && resolve(transcript);
  try {
    await checkHandshake(resolve(cli), recording, home);
  } finally {
    try {
      // A rejected connection can still give us a useful partial transcript.
      if (compare) await compareHandshake(recording, pin);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  }
}

async function compareHandshake(recording, pin) {
  const fixtures = fileURLToPath(new URL("../test/fixtures/cli-transcripts/", import.meta.url));
  const baseline = selectTranscript(await readdir(fixtures), pin);
  if (!baseline) {
    console.log(`No transcript for SDK pin ${pin}. Checking handshake assertions only.`);
    return;
  }
  const expected = await readFile(join(fixtures, baseline), "utf8");
  const actual = await readFile(recording, "utf8").catch((error) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  const changes = handshakeDiff(expected, actual);
  if (changes) {
    console.error(`Signed-out CLI handshake changed:\n--- ${baseline}\n+++ observed\n${changes}`);
    process.exitCode = 1;
  }
}

export function selectTranscript(files, pin) {
  if (pin !== undefined) return files.find((name) => name === `${pin}.jsonl`);
  const versions = files.filter((name) => /^\d+\.\d+\.\d+\.jsonl$/.test(name));
  assert.ok(versions.length, "No versioned CLI transcripts found.");
  return versions.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
}

function frames(text) {
  const messages = [];
  for (const line of text.trim().split("\n").filter(Boolean)) {
    const frame = JSON.parse(line);
    // Notifications have no request ID and do not participate in the handshake.
    if (frame.id === undefined && frame.method !== undefined) continue;
    // The CLI release changes independently of the protocol.
    if (frame.method === "status.get" && typeof frame.result?.version === "string") {
      frame.result.version = "<version>";
    }
    messages.push(frame);
  }
  // Status and auth run concurrently. Keep each request and reply together.
  return messages.sort((a, b) => a.id - b.id).map((frame) => JSON.stringify(frame));
}

export function handshakeDiff(expected, actual) {
  const edits = diff(frames(actual), frames(expected));
  if (edits.every(([kind]) => kind === 0)) return "";
  return edits.map(([kind, line]) => `${kind === 0 ? " " : kind > 0 ? "+" : "-"}${line}`).join("\n");
}

async function checkHandshake(cliPath, transcriptPath, home) {
  const timeout = new AbortController();
  const proxy = fileURLToPath(new URL("../test/fixtures/fake-copilot-cli.js", import.meta.url));
  const launcher = transcriptPath ? { path: process.execPath, args: [proxy, "--proxy", cliPath] }
    : /\.js$/i.test(cliPath) ? { path: process.execPath, args: [cliPath] } : { path: cliPath };
  // Start with an empty home and pass only the environment needed to spawn the CLI.
  const { SystemRoot, WINDIR } = process.env;
  const env = signedOutEnvironment(home, {
    SystemRoot, WINDIR,
    USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_CACHE_HOME: home, GIT_CONFIG_NOSYSTEM: "1",
    ...(transcriptPath ? { FAKE_CLI_TRANSCRIPT: transcriptPath } : {}),
  });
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
    await client.forceStop();
  }
}
