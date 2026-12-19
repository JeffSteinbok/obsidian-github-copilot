import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

globalThis.window ??= globalThis;

class Base {}
const stub = {
  Plugin: class {
    constructor(app, manifest) { this.app = app; this.manifest = manifest; }
    loadData() { return null; }
    saveData() {}
    registerView() {}
    addRibbonIcon() {}
    addCommand() {}
    addSettingTab() {}
  },
  ItemView: Base, PluginSettingTab: Base, Setting: Base, Component: Base, Modal: Base,
  Notice: class {}, TFile: class { constructor(path) { this.path = path; } }, TExternalFile: class {}, TFolder: class {},
  FileSystemAdapter: class {
    constructor(vault) { this.vault = vault; }
    getBasePath() { return this.vault; }
    getFullPath(relative) { return path.join(this.vault, relative); }
  },
  MarkdownRenderer: { render() {} }, setIcon() {}, addIcon() {}, normalizePath: (p) => p,
};
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === "obsidian" ? stub : origLoad.call(this, req, ...rest); };

const require = createRequire(import.meta.url);
let Plugin;
try {
  Plugin = require("../../main.js").default;
} finally {
  Module._load = origLoad;
}

export function loadPlugin(vault) {
  const adapter = new stub.FileSystemAdapter(vault);
  const note = new stub.TFile("smoke-test.md");
  const calls = [];
  const app = {
    loadLocalStorage: () => null,
    saveLocalStorage() {},
    vault: {
      adapter,
      configDir: ".obsidian",
      getFileByPath: (relative) => relative === note.path ? note : null,
      getAbstractFileByPath: (relative) => relative === note.path ? note : null,
      async process(file, edit) {
        assert.equal(file, note);
        calls.push("write");
        const target = adapter.getFullPath(file.path);
        await fs.promises.writeFile(target, edit(await fs.promises.readFile(target, "utf8")));
      },
      getRoot: () => ({ children: [note] }),
      cachedRead(file) {
        assert.equal(file, note);
        calls.push("read");
        return fs.promises.readFile(adapter.getFullPath(file.path), "utf8");
      },
    },
    workspace: { getActiveFile: () => null, getLeavesOfType: () => [] },
    metadataCache: { getFileCache: () => null },
  };
  const plugin = new Plugin(app, { id: "github-copilot-vault" });
  return { plugin, calls, file: adapter.getFullPath(note.path) };
}
