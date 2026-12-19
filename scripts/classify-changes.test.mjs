import assert from "node:assert/strict";
import test from "node:test";
import { isVersionOnly } from "./classify-changes.mjs";

const make = (base, head) => (side, file) => (side === "base" ? base[file] : head[file]) ?? null;
const json = (value) => JSON.stringify(value);

test("a version bump of the version files is version-only", () => {
  const base = {
    "package.json": json({ version: "0.2.1", dependencies: { a: "1" } }),
    "package-lock.json": json({ version: "0.2.1", packages: { "": { version: "0.2.1", name: "x" } } }),
    "manifest.json": json({ version: "0.2.1", minAppVersion: "1.14.4" }),
    "manifest-beta.json": json({ version: "0.2.1-beta.1" }),
    "versions.json": json({ "0.2.1": "1.14.4" }),
  };
  const head = {
    "package.json": json({ version: "0.2.2", dependencies: { a: "1" } }),
    "package-lock.json": json({ version: "0.2.2", packages: { "": { version: "0.2.2", name: "x" } } }),
    "manifest.json": json({ version: "0.2.2", minAppVersion: "1.14.4" }),
    "manifest-beta.json": json({ version: "0.2.2" }),
    "versions.json": json({ "0.2.1": "1.14.4", "0.2.2": "1.14.4" }),
  };
  assert.equal(isVersionOnly(Object.keys(head), make(base, head)), true);
});

test("source files are not version-only", () => {
  assert.equal(isVersionOnly(["src/main.ts"], () => "{}"), false);
});

test("an empty diff is not version-only", () => {
  assert.equal(isVersionOnly([], () => "{}"), false);
});

test("a dependency change in package.json is not version-only", () => {
  const base = { "package.json": json({ version: "1", dependencies: { a: "1" } }) };
  const head = { "package.json": json({ version: "2", dependencies: { a: "2" } }) };
  assert.equal(isVersionOnly(["package.json"], make(base, head)), false);
});

test("changing the minimum app version is not version-only", () => {
  const base = { "manifest.json": json({ version: "1", minAppVersion: "1.0.0" }) };
  const head = { "manifest.json": json({ version: "2", minAppVersion: "1.5.0" }) };
  assert.equal(isVersionOnly(["manifest.json"], make(base, head)), false);
});

test("rewriting an existing versions.json entry is not version-only", () => {
  const base = { "versions.json": json({ "1.0.0": "1.0.0" }) };
  const head = { "versions.json": json({ "1.0.0": "9.0.0" }) };
  assert.equal(isVersionOnly(["versions.json"], make(base, head)), false);
});

test("unparseable JSON is not version-only", () => {
  const base = { "manifest.json": "{}" };
  const head = { "manifest.json": "{" };
  assert.equal(isVersionOnly(["manifest.json"], make(base, head)), false);
});
