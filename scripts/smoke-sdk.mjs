// Loads the built main.js with a stub "obsidian" module and drives CopilotService against the real CLI.
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";

globalThis.window ??= globalThis;

const vault = fs.mkdtempSync(path.join(os.tmpdir(), "gcv-smoke-"));
class Base { constructor() {} }
const stub = {
  Plugin: class { constructor(app, manifest) { this.app = app; this.manifest = manifest; } loadData() { return null; } saveData() {} registerView() {} addRibbonIcon() {} addCommand() {} addSettingTab() {} },
  ItemView: Base, PluginSettingTab: Base, Setting: Base, Component: Base, Modal: Base,
  Notice: class {}, TFile: class { constructor(path) { this.path = path; } }, TExternalFile: class {}, TFolder: class {},
  FileSystemAdapter: class { getBasePath() { return vault; } getFullPath(relative) { return path.join(vault, relative); } },
  MarkdownRenderer: { render() {} }, setIcon() {}, addIcon() {}, normalizePath: (p) => p,
};
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === "obsidian" ? stub : origLoad.call(this, req, ...rest); };

const require = createRequire(import.meta.url);
const Plugin = require("../main.js").default;
const adapter = new stub.FileSystemAdapter();
const note = new stub.TFile("smoke-test.md");
const noteText = "Vault smoke check: the lighthouse is emerald.";
let noteReads = 0;
const app = {
  loadLocalStorage: () => null,
  saveLocalStorage() {},
  vault: {
    adapter,
    configDir: ".obsidian",
    getFileByPath: (relative) => relative === note.path ? note : null,
    getMarkdownFiles: () => [note],
    getRoot: () => ({ children: [note] }),
    cachedRead(file) {
      assert.equal(file, note);
      noteReads++;
      return fs.promises.readFile(adapter.getFullPath(file.path), "utf8");
    },
  },
  workspace: { getActiveFile: () => null },
  metadataCache: { getFileCache: () => null },
};
const plugin = new Plugin(app, { id: "github-copilot-vault" });
try {
  await plugin.onload();
  plugin.settings.loadUserConfig = false;
  plugin.settings.logLevel = "off";
  const timeout = new AbortController();
  try {
    await Promise.race([
      plugin.service.connect(),
      setTimeout(60_000, undefined, { signal: timeout.signal }).then(() => {
        throw new Error("Timed out connecting to the Copilot CLI.");
      }),
    ]);
  } finally {
    timeout.abort();
  }
  const state = plugin.store.getState();
  assert.equal(state.connection, "ready", state.connectionError);
  const fusion = state.models.filter((model) => model.group === "fusion");
  if (process.env.GCV_REQUIRE_FUSION === "1") {
    assert.ok(fusion.length, "The signed-in Copilot account did not offer Fusion.");
  }
  console.log(`Connected to CLI ${state.cliVersion}. Fusion: ${fusion.map((model) => model.label).join(", ")}.`);
  if (process.argv.includes("--send")) {
    await fs.promises.writeFile(adapter.getFullPath(note.path), noteText);
    plugin.settings.model = process.env.GCV_MODEL ?? (fusion.some((model) => model.value === "fusion:standard") ? "fusion:standard" : "");
    await plugin.service.setModel(plugin.settings.model);
    await plugin.service.send(`Use vault_read_note to read ${note.path}, then reply with the full text of the note.`, { includeActiveNote: false });
    const deadline = Date.now() + 120_000;
    while (plugin.store.getState().busy && Date.now() < deadline) await setTimeout(250);
    const { busy, messages } = plugin.store.getState();
    assert.ok(!busy, "The Copilot turn did not finish.");
    assert.ok(noteReads > 0, "The CLI did not invoke vault_read_note.");
    assert.ok(messages.some((message) => message.role === "assistant" && message.content.includes(noteText)),
      "The CLI did not return the fixture note text.");
    console.log("The model read the temporary vault note and returned its text.");
  }
  if (process.argv.includes("--connectors")) {
    const diagnostics = await plugin.service.connectorDiagnostics();
    assert.ok(["enabled", "disabled", "unavailable", "error"].includes(diagnostics.discovery));
    assert.ok(["enabled", "disabled", "unavailable", "no active chat", "error"].includes(diagnostics.session));
    if (process.argv.includes("--send")) assert.notEqual(diagnostics.session, "no active chat");
    console.log("Cloud connector diagnostics:", JSON.stringify(diagnostics));
  }
} finally {
  try {
    await plugin.service?.dispose();
  } finally {
    fs.rmSync(vault, { recursive: true, force: true });
    Module._load = origLoad;
  }
}
