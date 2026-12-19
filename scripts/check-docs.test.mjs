import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkDisclosures, checkLinks } from "./check-docs.mjs";

test("checks privacy claims as well as headings", () => {
  const readme = readFileSync("README.md", "utf8");
  assert.deepEqual(checkDisclosures(readme), []);
  assert.match(checkDisclosures(readme.replace("read notes without prompting", "read notes")).join(), /vault mode/);
  assert.match(checkDisclosures(readme.replace("#### Process launch", "#### Processes")).join(), /process launch/);
});

test("validates local Markdown links, fragments, explicit anchors and images", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-check-"));
  try {
    writeFileSync(join(root, "guide.md"), "# Guide\n<a id=\"old\"></a>\n");
    writeFileSync(join(root, "README.md"), "# Local\n[self](#local) [ok](guide.md#old) [heading](guide.md#guide) [bad](guide.md#missing) ![missing](no.png)");
    assert.deepEqual(checkLinks(root, ["README.md"]).map((error) => error.split(": ")[1]), ["guide.md#missing", "no.png"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
