import assert from "node:assert/strict";
import test from "node:test";
import { handshakeDiff, newestTranscript } from "./check-cli-handshake.mjs";

test("selects the newest numeric release, ignoring unrelated files", () => {
  assert.equal(newestTranscript(["1.0.99.jsonl", "1.0.100.jsonl", "1.0.9.jsonl", "notes.jsonl"]), "1.0.100.jsonl");
  assert.throws(() => newestTranscript([]), /No versioned/);
});

const status = '{"method":"status.get","result":{"version":"1.0.123","protocolVersion":4}}';
const auth = '{"method":"auth.getStatus","result":{"isAuthenticated":false}}';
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

test("reports partial handshakes and extra notifications", () => {
  assert.match(handshakeDiff(baseline, status), /^-.*auth.getStatus/m);
  assert.match(handshakeDiff(baseline, ""), /^-.*status.get/m);
  assert.match(handshakeDiff(baseline, baseline + '{"method":"[redacted]"}'), /^\+.*redacted/m);
});
