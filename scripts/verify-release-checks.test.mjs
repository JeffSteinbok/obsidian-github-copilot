import { strict as assert } from "node:assert";
import { test } from "node:test";
import { verifyReleaseChecks } from "./verify-release-checks.mjs";

function passing() {
  return [
    { workflow_runs: ["CI", "Obsidian smoke test", "Copilot end-to-end"].map((name) =>
      ({ name, status: "completed", conclusion: "success" })) },
    [{ check_runs: [
      { id: 1, status: "completed", conclusion: "success" },
      { id: 2, status: "in_progress", conclusion: null }
    ] }],
    { statuses: [{ state: "success" }] },
    { jobs: [{ id: 2 }] }
  ];
}

test("accepts successful main checks while excluding the current release job", () => {
  assert.doesNotThrow(() => verifyReleaseChecks(...passing()));
});

test("rejects a missing, pending, or failed main push workflow", () => {
  const missing = passing();
  missing[0].workflow_runs.pop();
  assert.throws(() => verifyReleaseChecks(...missing), /Missing main push workflow/);
  for (const conclusion of [null, "failure"]) {
    const data = passing();
    data[0].workflow_runs[1].conclusion = conclusion;
    assert.throws(() => verifyReleaseChecks(...data), /pending or did not succeed/);
  }
});

test("rejects missing, pending, or failed checks and commit statuses", () => {
  const missing = passing();
  missing[1][0].check_runs.shift();
  assert.throws(() => verifyReleaseChecks(...missing), /main check/);
  for (const conclusion of [null, "failure"]) {
    const data = passing();
    data[1][0].check_runs[0].conclusion = conclusion;
    assert.throws(() => verifyReleaseChecks(...data), /main check/);
  }
  const status = passing();
  status[2].statuses[0].state = "pending";
  assert.throws(() => verifyReleaseChecks(...status), /commit status/);
});
