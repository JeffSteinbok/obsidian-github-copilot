import { App, type Setting, type SettingDefinitionRender, type SettingGroup } from "obsidian";
import type GitHubCopilotVaultPlugin from "../main";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { CopilotVaultSettingTab } from "./SettingsTab";

vi.mock("../services/cliPath", () => ({
  resolveCliPath: () => "/cli/copilot",
  resolveNodePath: () => "/node/bin/node",
}));

function setup() {
  const plugin = {
    settings: { ...DEFAULT_SETTINGS, model: "saved-model" },
    store: createChatStore({ connection: "ready", cliVersion: "1.2.3", login: "test-user" }),
    updateSettings: vi.fn().mockResolvedValue(undefined),
    service: {
      reconnect: vi.fn().mockResolvedValue(undefined),
      setModel: vi.fn().mockResolvedValue(undefined),
      markSessionStale: vi.fn(),
    },
  };
  const tab = new CopilotVaultSettingTab(new App(), plugin as unknown as GitHubCopilotVaultPlugin);
  const definitions = tab.getSettingDefinitions().flatMap((item) =>
    "type" in item && item.type === "group" ? item.items : [item]);
  const control = {
    inputEl: { addClass: vi.fn(), rows: 0 },
    setValue: vi.fn().mockReturnThis(),
    addOption: vi.fn().mockReturnThis(),
    setButtonText: vi.fn().mockReturnThis(),
    setPlaceholder: vi.fn().mockReturnThis(),
    setLimits: vi.fn().mockReturnThis(),
    onChange: vi.fn(),
    onClick: vi.fn(),
  };
  const addControl = (build: (input: typeof control) => void) => build(control);
  const setting = {
    settingEl: { addClass: vi.fn() },
    setDesc: vi.fn(),
    addText: addControl,
    addButton: addControl,
    addSlider: addControl,
    addToggle: addControl,
    addDropdown: addControl,
    addTextArea: addControl,
  };
  function render(name: string) {
    vi.clearAllMocks();
    const item = definitions.find((definition) => "name" in definition && definition.name === name);
    expect(item).toBeDefined();
    (item as SettingDefinitionRender).render(setting as unknown as Setting, {} as SettingGroup);
    return control.onChange.mock.lastCall?.[0] as ((value: string | boolean | number) => Promise<void>) | undefined;
  }
  return { plugin, tab, setting, control, render };
}

it("indexes settings and reconnects using the current executable paths", async () => {
  const { tab, plugin, setting, control, render } = setup();
  tab.update = vi.fn();

  render("Connection status");
  expect(setting.setDesc).toHaveBeenCalledWith("Connected · Copilot CLI 1.2.3 · signed in as test-user");
  const changeNodePath = render("Node.js path");
  expect(setting.setDesc).toHaveBeenCalledWith("Executable: /node/bin/node");
  await changeNodePath?.(" /new/node ");
  expect(plugin.updateSettings).toHaveBeenCalledWith({ nodePath: "/new/node" });

  const changeCliPath = render("Copilot CLI path");
  expect(setting.setDesc).toHaveBeenCalledWith("Leave empty to auto-detect. Detected: /cli/copilot");
  await changeCliPath?.(" /new/copilot ");
  expect(plugin.updateSettings).toHaveBeenCalledWith({ cliPath: "/new/copilot" });
  await control.onClick.mock.lastCall?.[0]();
  expect(plugin.service.reconnect).toHaveBeenCalledOnce();
  expect(tab.update).toHaveBeenCalledOnce();
});

it("persists settings and refreshes the session when needed", async () => {
  const { plugin, control, render } = setup();
  await render("Connection timeout")?.(30);
  expect(plugin.updateSettings).toHaveBeenCalledWith({ connectTimeoutSeconds: 30 });

  await render("Use my Copilot configuration")?.(true);
  expect(plugin.updateSettings).toHaveBeenCalledWith({ loadUserConfig: true });
  expect(plugin.service.markSessionStale).toHaveBeenCalledOnce();

  await render("Allow note changes without approval")?.(true);
  expect(plugin.updateSettings).toHaveBeenCalledWith({ allowNoteEditsWithoutApproval: true });

  await render("Default model")?.("new-model");
  expect(control.addOption).toHaveBeenCalledWith("saved-model", "saved-model");
  expect(plugin.updateSettings).toHaveBeenCalledWith({ model: "new-model" });
  expect(plugin.service.setModel).toHaveBeenCalledWith("new-model");

  await render("Custom instructions")?.("Use ISO dates.");
  expect(plugin.updateSettings).toHaveBeenCalledWith({ customInstructions: "Use ISO dates." });
  expect(plugin.service.markSessionStale).toHaveBeenCalledOnce();

  const changeLogLevel = render("Diagnostic log level");
  await changeLogLevel?.("invalid");
  expect(plugin.updateSettings).not.toHaveBeenCalled();
  await changeLogLevel?.("debug");
  expect(plugin.updateSettings).toHaveBeenCalledWith({ logLevel: "debug" });
});
