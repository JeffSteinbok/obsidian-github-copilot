import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("./check-bundle-scripts.mjs", import.meta.url));

async function checkBundle(t, bundle) {
  const directory = await mkdtemp(join(tmpdir(), "gcv-bundle-check-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "main.js");
  await writeFile(path, bundle);
  const result = spawnSync(process.execPath, [checker, path], { encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

const blocked = {
  createElement: 'document.createElement("script")',
  "case-insensitive createElement": "document.createElement ( 'SCRIPT' )",
  createElementNS: 'document.createElementNS("http://www.w3.org/1999/xhtml", "script")',
  innerHTML: 'node.innerHTML = "<script></script>"',
  "innerHTML append": 'node.innerHTML += "<script></script>"',
  outerHTML: 'node.outerHTML = "<ScRiPt src=x></ScRiPt>"',
  insertAdjacentHTML: 'node.insertAdjacentHTML("beforeend", "<script></script>")',
  write: 'document.write("<script></script>")',
  writeln: 'document.writeln("<script></script>")',
  createContextualFragment: 'range.createContextualFragment("<script></script>")',
};

for (const [name, bundle] of Object.entries(blocked)) {
  test(`rejects ${name}`, async (t) => {
    const { status, stderr } = await checkBundle(t, bundle);
    assert.equal(status, 1, stderr);
    assert.match(stderr, /contains runtime script-element creation/);
  });
}

const allowed = {
  "ordinary DOM elements": 'document.createElement("div"); document.createElementNS("svg", "path");',
  "safe HTML literals": 'node.innerHTML += "<p>Hi</p>"; node.outerHTML = "<scripture>text</scripture>";',
  "escaped script example": 'document.write("&lt;script&gt;"); document.createElement("scripture");',
};

for (const [name, bundle] of Object.entries(allowed)) {
  test(`accepts ${name}`, async (t) => {
    const { status, stdout, stderr } = await checkBundle(t, bundle);
    assert.equal(status, 0, stderr);
    assert.match(stdout, /passed the script-element check/);
  });
}
