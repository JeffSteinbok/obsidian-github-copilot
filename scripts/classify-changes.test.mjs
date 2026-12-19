import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { isDocsOnly, isVersionOnly } from "./classify-changes.mjs";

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

test("docs allowlist excludes release inputs, code, workflows, scripts and uncertain paths", () => {
  for (const files of [["README.md"], ["CONTRIBUTING.md", "docs/troubleshooting.md"], ["docs/nested/guide.md"]]) {
    assert.equal(isDocsOnly(files), true);
  }
  for (const files of [[], [""], [null], ["README.md", "src/main.ts"], ["RELEASING.md"],
    ["docs/image.png"], ["docs/../package.json"], ["docs/.github/workflow.md"], [".github/workflows/ci.yml"],
    ["scripts/readme.md"], ["package.json"], ["docs/release.yml"]]) {
    assert.equal(isDocsOnly(files), false);
  }
});

test("git ranges include every push commit, both sides of renames, and the PR merge base", () => {
  const dir = mkdtempSync(join(tmpdir(), "classify-ci-"));
  const classifier = resolve("scripts/classify-changes.mjs");
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const run = (...args) => execFileSync(process.execPath, [classifier, ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  try {
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "README.md"), "# Start\n");
    writeFileSync(join(dir, "code.txt"), "code\n");
    git("add", ".");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    writeFileSync(join(dir, "code.txt"), "changed\n");
    git("commit", "-qam", "code");
    writeFileSync(join(dir, "README.md"), "# Changed\n");
    git("commit", "-qam", "docs");
    assert.match(run(base, "HEAD", "direct"), /docs-only: false/);
    git("mv", "code.txt", "docs/guide.md");
    git("commit", "-qm", "rename");
    assert.match(run("HEAD^", "HEAD", "direct"), /docs-only: false/);
    git("rm", "docs/guide.md");
    git("commit", "-qm", "delete");
    assert.match(run("HEAD^", "HEAD", "direct"), /docs-only: true/);
    assert.match(run("HEAD", "HEAD", "direct"), /docs-only: false/);
    assert.throws(() => run("not-a-ref", "HEAD", "direct"));
    git("switch", "-q", "--detach", base);
    writeFileSync(join(dir, "README.md"), "# PR\n");
    git("commit", "-qam", "PR");
    const head = git("rev-parse", "HEAD");
    assert.match(run("HEAD@{1}", head, "merge-base"), /docs-only: true/);
    assert.ok(readFileSync(join(dir, "README.md"), "utf8").includes("PR"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
