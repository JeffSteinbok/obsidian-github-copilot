import GitHubCopilotVaultPlugin from "./main";

function setup(data: object | null, local: object | null = null, legacyLocal: object | null = null) {
  const app = {
    loadLocalStorage: vi.fn((storageKey: string) => storageKey === key ? local : legacyLocal),
    saveLocalStorage: vi.fn(),
  };
  const plugin = Object.assign(new GitHubCopilotVaultPlugin(), {
    app, manifest: { id: "github-copilot-vault-agent" },
    loadData: vi.fn(async () => data),
    saveData: vi.fn(async (_data: object) => {}),
    registerView: vi.fn(),
    addRibbonIcon: vi.fn(),
    addCommand: vi.fn(),
    addSettingTab: vi.fn(),
  });
  return { app, plugin };
}

const key = "github-copilot-vault-agent:executable-paths";

it("migrates legacy executable overrides and removes them from synced settings", async () => {
  const paths = { cliPath: "/legacy/copilot", nodePath: "/legacy/node" };
  const { app, plugin } = setup({ ...paths, model: "auto" });
  await plugin.onload();
  expect(app.loadLocalStorage).toHaveBeenCalledWith(key);
  expect(app.saveLocalStorage).toHaveBeenCalledWith(key, paths);
  expect(plugin.saveData).toHaveBeenCalledWith({ model: "auto" });
  expect(plugin.settings).toMatchObject({ ...paths, model: "auto" });
});

it("prefers device overrides, including a cleared path, over legacy synced paths", async () => {
  const local = { cliPath: "", nodePath: "/local/node" };
  const { app, plugin } = setup({ cliPath: "/legacy/copilot", nodePath: "/legacy/node" }, local);
  await plugin.onload();
  expect(app.saveLocalStorage).not.toHaveBeenCalled();
  expect(plugin.saveData).toHaveBeenCalledWith({});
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

it("copies existing device paths from the previous plugin ID", async () => {
  const paths = { cliPath: "", nodePath: "/old/device/node" };
  const { app, plugin } = setup({ cliPath: "/synced/copilot" }, null, paths);
  await plugin.onload();
  expect(app.loadLocalStorage).toHaveBeenCalledWith("github-copilot-vault:executable-paths");
  expect(app.saveLocalStorage).toHaveBeenCalledWith(key, paths);
  expect(plugin.settings).toMatchObject(paths);
});
