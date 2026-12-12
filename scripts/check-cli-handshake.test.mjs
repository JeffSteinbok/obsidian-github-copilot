import assert from "node:assert/strict";
import test from "node:test";
import { handshakeDiff, selectTranscript } from "./check-cli-handshake.mjs";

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
