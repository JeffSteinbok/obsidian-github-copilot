import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { Linter } from "eslint";
import ts from "typescript";
import tseslint from "typescript-eslint";
import { behaviourRule, findBehaviour } from "./behaviour-inventory.mjs";

const cases = [
  ['window.require("fs")', "fs"],
  ['globalThis.require("node:fs")', "fs"],
  ['require("original-fs")', "fs"],
  ['import { readFile } from "fs/promises"', "fs"],
  ['import { readFile as read } from "node:fs/promises"', "fs"],
  ['export { readFile as readAgain } from "fs"', "fs"],
  ['import cp = require("child_process")', "child_process"],
  ['import("node:child_process")', "child_process"],
  ['import { clipboard as clip } from "electron"', "electron"],
  ['import { shell, remote } from "electron"', "electron"],
  ['import * as desktop from "electron/renderer"', "electron"],
  ['const { shell: open } = window["require"]("electron")', "electron"],
  ['import("@electron/remote")', "electron"],
  ['const prefix = "node:"; globalThis["re" + "quire"](prefix + "fs")', "fs"],
  ['const load = window.require; load(`node:${"child_process"}`)', "child_process"],
  ['const { require: loadDesktop } = globalThis; loadDesktop("electron")', "electron"],
  ['import { createRequire } from "node:module"; createRequire(import.meta.url)("fs")', "fs"],
  ['import { createRequire as makeLoader } from "node:module"; const local = makeLoader(import.meta.url); local("fs")', "fs"],
  ['require.call(undefined, "original-fs")', "fs"],
  ['require.apply(undefined, ["child_process"])', "child_process"],
  ['const bound = window.require.bind(window); bound("electron")', "electron"],
  ['process.getBuiltinModule("node:fs")', "fs"],
  ['import(String("fs"))', "module name must be statically resolvable"],
  ['navigator.clipboard', "clipboard"],
  ['navigator["clip" + "board"]', "clipboard"],
  ['const { clipboard: localClipboard } = navigator', "clipboard"],
  ['app.vault.getMarkdownFiles()', "vault"],
  ['app.vault["get" + "Files"]()', "vault"],
  ['const { getAllLoadedFiles: all } = app.vault', "vault"],
  ['app.vault.getRoot().children', "vault"],
];
const preamble = 'import type { App } from "obsidian"; declare const app: App;';
const safe = [
  'import type { Stats } from "node:fs"',
  'document.body.children',
  'const collection = { list() {} }; collection.list()',
  'import("obsidian")',
];
const fixture = resolve("src/behaviour-inventory-fixture.ts");
const input = [preamble, ...cases.map(([code]) => code), ...safe].join(";\n");
const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile).config;
const options = ts.parseJsonConfigFileContent(config, ts.sys, process.cwd()).options;
const host = ts.createCompilerHost(options);
const getSourceFile = host.getSourceFile.bind(host);
host.getSourceFile = (file, languageVersion, ...args) => resolve(file) === fixture
  ? ts.createSourceFile(file, input, languageVersion, true)
  : getSourceFile(file, languageVersion, ...args);
const fixtureProgram = ts.createProgram([fixture], options, host);
const lintRule = "local/disclosed-behaviour";

test("the inventory and ESLint reject every restricted access in an undisclosed file", () => {
  const found = findBehaviour(fixtureProgram.getSourceFile(fixture), fixtureProgram.getTypeChecker(), process.cwd());
  const messages = new Linter().verify(input, {
    files: ["**/*.ts"],
    languageOptions: { parser: tseslint.parser, parserOptions: { programs: [fixtureProgram] } },
    plugins: { local: { rules: { "disclosed-behaviour": behaviourRule } } },
    rules: { [lintRule]: "error" },
  }, { filename: fixture });
  assert.ok(messages.every((message) => message.ruleId === lintRule), JSON.stringify(messages));
  assert.ok(found.every(({ approved }) => !approved));
  for (const [index, [code, category]] of cases.entries()) {
    const line = index + 2;
    assert.ok(found.some((item) => item.line === line && item.description.split(" — ")[0] === category), code);
    assert.ok(messages.some((message) => message.line === line && message.message.includes(category)), code);
  }
  assert.ok(found.every(({ line }) => line >= 2 && line <= cases.length + 1));
  assert.deepEqual(messages.map(({ line }) => line), found.map(({ line }) => line).sort((a, b) => a - b));
});

test("the inventory approves the disclosed uses in production source", () => {
  const { fileNames } = ts.parseJsonConfigFileContent(config, ts.sys, process.cwd());
  const program = ts.createProgram(fileNames, options);
  const checker = program.getTypeChecker();
  const found = fileNames.flatMap((filename) => findBehaviour(program.getSourceFile(filename), checker, process.cwd()));
  assert.ok(found.every(({ approved }) => approved));
  assert.deepEqual([...new Set(found.map(({ path, description }) => `${path}: ${description.split(" — ")[0]}`))].sort(), [
    "src/components/ChatPanel.ts: clipboard",
    "src/components/ErrorCallout.ts: clipboard",
    "src/components/MessageBubble.ts: clipboard",
    "src/settings/SettingsTab.ts: clipboard",
    "src/services/SdkBridge.ts: child_process",
    "src/services/SdkBridge.ts: fs",
    "src/services/acpSession.ts: child_process",
    "src/services/cliPath.ts: fs",
    "src/services/logger.ts: fs",
    "src/services/sdkHost.ts: child_process",
    "src/tools/vaultTools.ts: fs",
    "src/tools/vaultTools.ts: vault",
  ].sort());
});
