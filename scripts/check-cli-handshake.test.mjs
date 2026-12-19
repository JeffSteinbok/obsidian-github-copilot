import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import { configureBridge } from "../test/e2e/bridge.cjs";
import { signedOutEnvironment } from "../test/fixtures/signed-out.cjs";
import { handshakeDiff, selectTranscript } from "./check-cli-handshake.mjs";

test("the SDK host resolves only the inert gh even when gh sits beside Node", t => {
  const home = mkdtempSync(join(tmpdir(), "gcv-path-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const nodeBin = mkdtempSync(join(home, "node-"));
  const windows = process.platform === "win32";
  const decoy = windows ? "@exit /b 42\r\n" : "#!/bin/sh\nexit 42\n";
  writeFileSync(join(nodeBin, windows ? "gh.cmd" : "gh"), decoy, { mode: 0o700 });
  let child;
  const service = { deps: { createBridge(_node, env) { child = env; return { call() {} }; } } };
  configureBridge(service, home, "http://127.0.0.1", false);
  service.deps.createBridge(join(nodeBin, "node"), { ...service.deps.env, PATH: nodeBin });

  assert.equal(child.PATH.split(delimiter).length, 1);
  assert.equal(dirname(child.PATH), home);
  assert.notEqual(child.PATH, nodeBin);
  const options = { cwd: home, env: child, encoding: "utf8" };
  const probe = windows
    ? spawnSync(process.env.ComSpec, ["/d", "/c", "gh"], options)
    : spawnSync("gh", [], options);
  assert.equal(probe.status, 1);
  assert.equal(probe.stdout, "");
  assert.equal(probe.stderr, "");
});

test("the signed-out environment rejects ambiguous PATH entries before launch", t => {
  const home = mkdtempSync(join(tmpdir(), "gcv-path-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  assert.throws(() => signedOutEnvironment(home, { Path: home }), /Ambiguous PATH/);
  const split = mkdtempSync(join(home, `split${delimiter}`));
  assert.throws(() => signedOutEnvironment(split), /Invalid stub directory/);
});

test("selects the newest numeric release, ignoring unrelated files", () => {
  assert.equal(selectTranscript(["1.0.99.jsonl", "1.0.100.jsonl", "1.0.9.jsonl", "notes.jsonl"]), "1.0.100.jsonl");
  assert.throws(() => selectTranscript([]), /No versioned/);
});

test("the blocking job uses only an exact SDK pin, including prereleases", () => {
  const files = ["1.0.120.jsonl", "1.0.125.jsonl"];
  assert.equal(selectTranscript(files, "1.0.120-2"), undefined);
  files.push("1.0.120-2.jsonl");
  assert.equal(selectTranscript(files, "1.0.120-2"), "1.0.120-2.jsonl");
  assert.equal(selectTranscript(files), "1.0.125.jsonl");
});

const status = '{"direction":"cli-to-sdk","id":1,"method":"status.get","result":{"version":"1.0.123","protocolVersion":4}}';
const auth = '{"direction":"cli-to-sdk","id":2,"method":"auth.getStatus","result":{"isAuthenticated":false}}';
const baseline = `${status}\n${auth}\n`;

test("ignores release changes, including redacted prerelease versions", () => {
  for (const version of ["1.0.125", "[redacted]"]) {
    assert.equal(handshakeDiff(baseline, baseline.replace("1.0.123", version)), "");
  }
});

test("shows removed and added frames for protocol drift", () => {
  const changes = handshakeDiff(baseline, baseline.replace(":4", ":5"));
  assert.match(changes, /^-.*"protocolVersion":4/m);
  assert.match(changes, /^\+.*"protocolVersion":5/m);
});

test("reports partial handshakes and extra requests", () => {
  assert.match(handshakeDiff(baseline, status), /^-.*auth.getStatus/m);
  assert.match(handshakeDiff(baseline, ""), /^-.*status.get/m);
  assert.match(handshakeDiff(baseline, baseline + '{"id":0,"method":"[redacted]"}'), /^\+.*redacted/m);
});

test("ignores id-less notifications in either recording", () => {
  const notification = '{"direction":"cli-to-sdk","method":"[redacted]","params":"[redacted]"}';
  const recording = `${status}\n${notification}\n${auth}`;
  assert.equal(handshakeDiff(baseline, recording), "");
  assert.equal(handshakeDiff(recording, baseline), "");
});

test("accepts concurrent replies in either order but detects changed results", () => {
  const reversed = `${auth}\n${status}`;
  assert.equal(handshakeDiff(baseline, reversed), "");
  assert.match(handshakeDiff(baseline, reversed.replace("false", "true")), /^\+.*isAuthenticated.*true/m);
});
