import assert from "node:assert/strict";
import test from "node:test";
import { checkGate } from "./check-ci-gate.mjs";

function results(version, docs, docsResult, fullResult) {
  return {
    changes: { result: "success", outputs: { version_only: version, docs_only: docs } },
    docs: { result: docsResult },
    check: { result: fullResult },
    "community-directory": { result: fullResult },
    "cli-handshake": { result: fullResult },
  };
}

test("accepts only the jobs expected for each classification", () => {
  for (const value of [
    results("true", "false", "skipped", "skipped"),
    results("false", "true", "success", "skipped"),
    results("false", "false", "success", "success"),
  ]) assert.doesNotThrow(() => checkGate(value));
});

test("rejects failed, missing, cancelled, or unexpectedly skipped jobs and invalid outputs", () => {
  for (const result of ["failure", "cancelled", "skipped", undefined]) {
    const value = results("false", "true", result, "skipped");
    assert.throws(() => checkGate(value), /docs/);
  }
  const failed = results("false", "false", "success", "skipped");
  assert.throws(() => checkGate(failed), /check/);
  failed.changes.result = "failure";
  assert.throws(() => checkGate(failed), /classification/);
  for (const [version, docs] of [["true", "true"], ["", "false"], ["false", undefined]]) {
    assert.throws(() => checkGate(results(version, docs, "success", "success")), /classification/);
  }
});
