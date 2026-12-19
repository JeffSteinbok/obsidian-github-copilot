import { Notice, type App, type PluginManifest, type Workspace } from "obsidian";
import userEvent from "@testing-library/user-event";
import GitHubCopilotVaultPlugin, { ensureChatLeaf } from "./main";
import { VIEW_TYPE_COPILOT_VAULT } from "./types/settings";

vi.mock("obsidian", async (importOriginal) => ({
  ...await importOriginal<typeof import("./__mocks__/obsidian")>(),
  Notice: vi.fn(function () {}),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(Notice).mockClear();
});

function setup(data: object | null, local: object | null = null, previousLocal: object | null = null) {
  const app = {
    loadLocalStorage: vi.fn((storageKey: string) => {
      if (storageKey === key) return local;
      if (storageKey === previousKey) return previousLocal;
      return null;
    }),
    saveLocalStorage: vi.fn(),
  };
  const manifest = { id: "github-copilot-vault", version: "0.1.3" } as PluginManifest;
  const plugin = Object.assign(new GitHubCopilotVaultPlugin(app as unknown as App, manifest), {
    app, manifest,
    loadData: vi.fn(async () => data),
    saveData: vi.fn(async (_data: object) => {}),
    registerView: vi.fn(),
    addRibbonIcon: vi.fn(),
    addCommand: vi.fn(),
    addSettingTab: vi.fn(),
  });
  return { app, plugin };
}

const key = "github-copilot-vault:executable-paths";
const previousKey = "github-copilot-vault-agent:executable-paths";

it("migrates legacy executable overrides and removes them from synced settings", async () => {
  const paths = { cliPath: "/legacy/copilot", nodePath: "/legacy/node" };
  const { app, plugin } = setup({ ...paths, model: "auto" });
  await plugin.onload();
  expect(app.loadLocalStorage).toHaveBeenCalledWith(key);
  expect(app.saveLocalStorage).toHaveBeenCalledWith(key, paths);
  expect(plugin.saveData).toHaveBeenCalledWith(expect.objectContaining({ model: "auto", settingsVersion: 1 }));
  expect(plugin.settings).toMatchObject({ ...paths, model: "auto" });
});

it("prefers current device overrides, including a cleared path, over prior device and synced paths", async () => {
  const local = { cliPath: "", nodePath: "/local/node" };
  const { app, plugin } = setup({ cliPath: "/legacy/copilot", nodePath: "/legacy/node" }, local, { cliPath: "/old/copilot", nodePath: "/old/node" });
  await plugin.onload();
  expect(app.loadLocalStorage).not.toHaveBeenCalledWith(previousKey);
  expect(app.saveLocalStorage).not.toHaveBeenCalled();
  expect(plugin.saveData).toHaveBeenCalledWith(expect.objectContaining({ settingsVersion: 1 }));
  expect(plugin.settings).toMatchObject(local);
});

it("writes executable path updates locally and omits both paths from subsequent synced writes", async () => {
  const { app, plugin } = setup(null);
  await plugin.onload();
  expect(app.saveLocalStorage).toHaveBeenCalledWith(key, { cliPath: "", nodePath: "" });
  await plugin.updateSettings({ cliPath: "/local/copilot" });
  expect(app.saveLocalStorage).toHaveBeenCalledWith(key, { cliPath: "/local/copilot", nodePath: "" });
  expect(plugin.saveData).not.toHaveBeenCalled();
  await plugin.updateSettings({ nodePath: "/local/node", model: "auto" });
  expect(app.saveLocalStorage).toHaveBeenLastCalledWith(key, { cliPath: "/local/copilot", nodePath: "/local/node" });
  expect(plugin.saveData).toHaveBeenCalledWith(expect.objectContaining({ model: "auto" }));
  const [saved] = plugin.saveData.mock.calls[0];
  expect(saved).not.toHaveProperty("cliPath");
  expect(saved).not.toHaveProperty("nodePath");
});

it("migrates device paths saved by unreleased builds before using synced paths", async () => {
  const previous = { cliPath: "", nodePath: "/old/node" };
  const { app, plugin } = setup({ cliPath: "/legacy/copilot" }, null, previous);
  await plugin.onload();
  expect(app.loadLocalStorage).toHaveBeenCalledWith(previousKey);
  expect(app.saveLocalStorage).toHaveBeenCalledWith(key, previous);
  expect(plugin.settings).toMatchObject(previous);
  expect(plugin.saveData).toHaveBeenCalledWith(expect.objectContaining({ settingsVersion: 1 }));
});

it("validates synced fields and clamps the timeout without replacing valid values", async () => {
  const { plugin } = setup({
    model: "example", customInstructions: 42, logLevel: "verbose",
    loadUserConfig: true, allowNoteEditsWithoutApproval: "true", connectTimeoutSeconds: 400,
  });
  await plugin.onload();
  expect(plugin.settings).toMatchObject({
    settingsVersion: 1, model: "example", customInstructions: "", logLevel: "info",
    loadUserConfig: true, allowNoteEditsWithoutApproval: false, connectTimeoutSeconds: 120,
  });
});

it("captures the selection and waits for startup before sending it", async () => {
  const { plugin } = setup(null);
  await plugin.onload();
  vi.spyOn(plugin, "activateView").mockResolvedValue();
  const startup = Promise.withResolvers<void>();
  const connect = vi.spyOn(plugin.service, "connect").mockReturnValue(startup.promise);
  const send = vi.spyOn(plugin.service, "send").mockResolvedValue(true);
  const command = plugin.addCommand.mock.calls.find(([item]) => item.id === "ask-about-selection")![0];
  const editor = { getSelection: vi.fn().mockReturnValue("First selection") };
  const sending = command.editorCallback(editor);
  await Promise.resolve();
  expect(connect).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  editor.getSelection.mockReturnValue("A later selection");
  startup.resolve();
  await sending;
  expect(send).toHaveBeenCalledWith("Explain this passage:\n\nFirst selection");
});

it("copies only sanitized recent diagnostics and clears them when logging is turned off", async () => {
  userEvent.setup();
  vi.stubGlobal("activeDocument", document);
  const { plugin } = setup(null);
  await plugin.onload();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  vi.spyOn(console, "info").mockImplementation(() => {});
  plugin["logger"].log("info", "connection.ready", {
    modelCount: 2, path: "/private/note.md", prompt: "private prompt", authType: "private-token",
  });
  const command = plugin.addCommand.mock.calls.find(([item]) => item.id === "copy-recent-diagnostics")![0];
  await command.callback();
  const copied = writeText.mock.calls[0][0];
  expect(JSON.parse(copied)).toMatchObject({ event: "connection.ready", modelCount: 2 });
  expect(copied).not.toMatch(/private|path|prompt|authType/);
  await plugin.updateSettings({ logLevel: "off" });
  await plugin.updateSettings({ logLevel: "info" });
  await command.callback();
  expect(writeText).toHaveBeenCalledOnce();
  vi.restoreAllMocks();
});

it("does not copy when diagnostics are off and handles clipboard failure", async () => {
  userEvent.setup();
  vi.stubGlobal("activeDocument", document);
  const { plugin } = setup(null);
  await plugin.onload();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
  vi.spyOn(console, "info").mockImplementation(() => {});
  const command = plugin.addCommand.mock.calls.find(([item]) => item.id === "copy-recent-diagnostics")![0];
  await plugin.updateSettings({ logLevel: "off" });
  await command.callback();
  expect(writeText).not.toHaveBeenCalled();
  expect(Notice).toHaveBeenCalledWith("Diagnostic logging is off");
  await plugin.updateSettings({ logLevel: "info" });
  plugin["logger"].log("info", "connection.ready");
  await expect(command.callback()).resolves.toBeUndefined();
  expect(writeText).toHaveBeenCalledOnce();
  expect(Notice).toHaveBeenCalledWith("Could not copy recent Copilot diagnostics");
  vi.restoreAllMocks();
});

it("opens the plugin settings when supported and otherwise explains how to find them", async () => {
  const { app, plugin } = setup(null);
  await plugin.onload();
  const setting = { open: vi.fn(), openTabById: vi.fn() };
  Object.assign(app, { setting });
  plugin["openSettings"]();
  expect(setting.open).toHaveBeenCalledOnce();
  expect(setting.openTabById).toHaveBeenCalledWith(plugin.manifest.id);
  setting.openTabById.mockImplementation(() => { throw new Error("unavailable"); });
  plugin["openSettings"]();
  expect(Notice).toHaveBeenCalledWith("Open Settings and select GitHub Copilot Vault Agent.");
  Object.assign(app, { setting: {} });
  plugin["openSettings"]();
  expect(Notice).toHaveBeenCalledWith("Open Settings and select GitHub Copilot Vault Agent.");
});

it("reveals an existing chat leaf or configures a new one before revealing it", async () => {
  const leaf = { setViewState: vi.fn(async () => {}) };
  const workspace = {
    getLeavesOfType: vi.fn().mockReturnValueOnce([leaf]).mockReturnValue([]),
    getRightLeaf: vi.fn().mockReturnValueOnce(leaf).mockReturnValue(null),
    revealLeaf: vi.fn(async () => {}),
  };
  const open = () => ensureChatLeaf(workspace as unknown as Workspace);

  await expect(open()).resolves.toBe(leaf);
  expect(workspace.getRightLeaf).not.toHaveBeenCalled();
  expect(leaf.setViewState).not.toHaveBeenCalled();
  expect(workspace.revealLeaf).toHaveBeenCalledWith(leaf);

  workspace.revealLeaf.mockClear();
  await expect(open()).resolves.toBe(leaf);
  expect(workspace.getRightLeaf).toHaveBeenCalledWith(false);
  expect(leaf.setViewState).toHaveBeenCalledWith({ type: VIEW_TYPE_COPILOT_VAULT, active: true });
  expect(leaf.setViewState).toHaveBeenCalledBefore(workspace.revealLeaf);
  await expect(open()).resolves.toBeNull();
  expect(workspace.revealLeaf).toHaveBeenCalledOnce();
});

it("reveals the view before starting a new chat and disposes the service on unload", async () => {
  const { plugin } = setup(null);
  await plugin.onload();
  const reveal = Promise.withResolvers<void>();
  const activate = vi.spyOn(plugin, "activateView").mockReturnValue(reveal.promise);
  const freshChat = vi.spyOn(plugin.service, "newChat").mockResolvedValue();
  const dispose = vi.spyOn(plugin.service, "dispose").mockResolvedValue();
  const command = plugin.addCommand.mock.calls.find(([item]) => item.id === "new-chat")![0];
  const running = command.callback();
  expect(activate).toHaveBeenCalledOnce();
  expect(freshChat).not.toHaveBeenCalled();
  reveal.resolve();
  await running;
  expect(freshChat).toHaveBeenCalledOnce();
  plugin.onunload();
  expect(dispose).toHaveBeenCalledOnce();
});

it("opens the chat from the ribbon and open-chat command", async () => {
  const { plugin } = setup(null);
  await plugin.onload();
  const activate = vi.spyOn(plugin, "activateView").mockResolvedValue();
  const ribbon = plugin.addRibbonIcon.mock.calls[0][2];
  const command = plugin.addCommand.mock.calls.find(([item]) => item.id === "open-chat")![0];
  ribbon();
  command.callback();
  expect(activate).toHaveBeenCalledTimes(2);
});
