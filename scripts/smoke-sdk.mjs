// Loads the built main.js with a stub "obsidian" module and drives CopilotService against the real CLI.
import Module from "node:module";
import { createRequire } from "node:module";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

const vault = fs.mkdtempSync(path.join(os.tmpdir(), "gcv-smoke-"));
class Base { constructor() {} }
const stub = {
  Plugin: class { constructor(app, manifest) { this.app = app; this.manifest = manifest; } loadData() { return null; } saveData() {} registerView() {} addRibbonIcon() {} addCommand() {} addSettingTab() {} },
  ItemView: Base, PluginSettingTab: Base, Setting: Base, Component: Base, Modal: Base,
  Notice: class {}, TFile: class {}, TFolder: class {},
  FileSystemAdapter: class { getBasePath() { return vault; } },
  MarkdownRenderer: { render() {} }, setIcon() {}, addIcon() {}, normalizePath: (p) => p,
};
const origLoad = Module._load;
Module._load = function (req, ...rest) { return req === "obsidian" ? stub : origLoad.call(this, req, ...rest); };

const require = createRequire(import.meta.url);
const Plugin = require("../main.js").default;
const adapter = new stub.FileSystemAdapter();
const app = { vault: { adapter, getName: () => "smoke", getMarkdownFiles: () => [], getRoot: () => ({ children: [] }) }, workspace: { getActiveFile: () => null }, metadataCache: { getFileCache: () => null } };
const plugin = new Plugin(app, { id: "github-copilot-vault" });
await plugin.onload();
const t0 = Date.now();
await plugin.service.connect();
const s = plugin.store.getState();
console.log("connection:", s.connection, s.connectionError ?? "", `(${Date.now() - t0} ms)`, "cli", s.cliVersion);
const fusion = s.models.filter((m) => m.group === "fusion").map((m) => m.label);
console.log("fusion options:", fusion);
if (s.connection !== "ready" || fusion.length === 0) process.exit(1);
if (process.argv.includes("--send")) {
  plugin.settings.model = process.env.GCV_MODEL ?? "fusion:standard";
  await plugin.service.setModel(plugin.settings.model);
  { const o = plugin.service.onEvent.bind(plugin.service); plugin.service.onEvent = (e) => { if (process.env.GCV_DEBUG && !/delta/.test(e.type)) console.log("EV", e.type, JSON.stringify(e.data ?? {}).slice(0, 200)); o(e); }; }
  console.log("model set"); if (process.env.GCV_DEBUG) plugin.store.subscribe((st) => { const m = st.messages.at(-1); if (m) console.log("state", st.busy, m.role, m.status ?? "", m.content.slice(0, 60)); });
  await plugin.service.send("Reply with exactly: pong", { includeActiveNote: false }); console.log("send returned");
  const deadline = Date.now() + 120000;
  while (plugin.store.getState().busy && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
  const msgs = plugin.store.getState().messages;
  console.log("messages:", JSON.stringify(msgs.map((m) => ({ role: m.role, content: m.content.slice(0, 80) }))));
}
await plugin.onunload();
fs.rmSync(vault, { recursive: true, force: true });
process.exit(0);
