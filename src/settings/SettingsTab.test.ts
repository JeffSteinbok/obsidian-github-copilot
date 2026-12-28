import { App, Notice, type Setting, type SettingDefinitionRender, type SettingGroup } from "obsidian";
import type GitHubCopilotVaultPlugin from "../main";
import { classifyError, failure } from "../services/errors";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { CopilotVaultSettingTab } from "./SettingsTab";

vi.mock("../services/cliPath", () => ({
  resolveCliPath: () => ({ path: "/cli/copilot" }),
  resolveNodePath: (value: string) => value === "relative" ? { problem: "relative" } : { path: "/node/bin/node" },
}));
vi.mock("obsidian", async (importOriginal) => ({
  ...await importOriginal<typeof import("../__mocks__/obsidian")>(),
  Notice: vi.fn(function () {}),
}));

function setup() {
  const plugin = {
    manifest: { name: "GitHub Copilot Vault Agent", version: "0.1.1" },
    settings: { ...DEFAULT_SETTINGS, model: "saved-model" },
    store: createChatStore({ connection: "ready", cliVersion: "1.2.3", login: "test-user" }),
    updateSettings: vi.fn().mockResolvedValue(undefined),
    service: {
      reconnect: vi.fn().mockResolvedValue(undefined),
      newChat: vi.fn().mockResolvedValue(undefined),
      setModel: vi.fn().mockResolvedValue(undefined),
      markSessionStale: vi.fn(),
      mcpSignInServers: vi.fn(),
      connectorDiagnostics: vi.fn().mockResolvedValue({
        authType: "user", discovery: "enabled", accountCount: 2, matchingAccounts: 1,
        catalog: "checked", connectedCount: 4, session: "disabled", sessionStatus: "checked",
        sessionMcpToolsAllowed: true, sessionAccount: "selected", runtimeServers: 1, runtimeServerStates: { connected: 1 },
        cloudServers: [{ name: "Sample connector", state: "connected" }],
        mcpStatus: "checked", mcpServerStates: { connected: 1, "needs-auth": 1 },
        mcpServers: [{ name: "Sample MCP", state: "connected", source: "user" }, { name: "<img>", state: "needs-auth" }],
      }),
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
    setIcon: vi.fn().mockReturnThis(),
    setTooltip: vi.fn().mockReturnThis(),
    setPlaceholder: vi.fn().mockReturnThis(),
    setLimits: vi.fn().mockReturnThis(),
    onChange: vi.fn(),
    onClick: vi.fn(),
  };
  const addControl = (build: (input: typeof control) => void) => build(control);
  const writeText = vi.fn().mockResolvedValue(undefined);
  const descEl = document.createElement("div");
  vi.spyOn(descEl, "createEl");
  vi.spyOn(descEl, "createDiv");
  const setting = {
    settingEl: { addClass: vi.fn(), ownerDocument: { defaultView: { navigator: { clipboard: { writeText } } } } },
    setDesc: vi.fn((text: string) => { descEl.textContent = text; }),
    descEl,
    controlEl: { empty: vi.fn(), createSpan: vi.fn(() => document.createElement("span")), createEl: vi.fn().mockReturnValue({ setAttrs: vi.fn() }) },
    addText: addControl,
    addButton: addControl,
    addExtraButton: addControl,
    addSlider: addControl,
    addToggle: addControl,
    addDropdown: addControl,
    addTextArea: addControl,
  };
  function render(name: string) {
    vi.clearAllMocks();
    const item = definitions.find((definition) => definition && "name" in definition && definition.name === name);
    expect(item).toBeDefined();
    (item as SettingDefinitionRender).render(setting as unknown as Setting, {} as SettingGroup);
    return control.onChange.mock.lastCall?.[0] as ((value: string | boolean | number) => Promise<void>) | undefined;
  }
  return { plugin, tab, setting, control, render, writeText };
}

it("shows the installed plugin identity before other settings", () => {
  const { tab, setting, render } = setup();
  expect(tab.getSettingDefinitions()[0]).toMatchObject({ name: "GitHub Copilot Vault Agent", searchable: false });
  render("GitHub Copilot Vault Agent");
  expect(setting.setDesc).toHaveBeenCalledWith("Version 0.1.1");
  expect(setting.descEl.createEl).toHaveBeenCalledWith("a", expect.objectContaining({
    href: "https://github.com/JeffSteinbok/obsidian-github-copilot",
  }));
  const link = setting.descEl.querySelector("a");
  expect(link).toHaveTextContent("View on GitHub");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(link?.querySelector('[data-gcv-icon="gcv-github"]')).toHaveAttribute("aria-hidden", "true");
  expect(setting.descEl.createDiv).toHaveBeenCalledWith({ text: "Unofficial plugin. Not affiliated with GitHub or Microsoft." });
  expect(setting.descEl.createDiv).toHaveBeenCalledWith(expect.objectContaining({ text: "Made with ♥ by Jeff Steinbok" }));
});

it("indexes settings and reconnects using the current executable paths", async () => {
  const { tab, plugin, setting, control, render } = setup();
  tab.update = vi.fn();

  render("Connection status");
  expect(setting.setDesc).toHaveBeenCalledWith("Connected · Copilot CLI 1.2.3 · signed in as test-user");
  const changeNodePath = render("Node.js path");
  expect(setting.setDesc).toHaveBeenCalledWith("Leave empty to auto-detect. Executable: /node/bin/node");
  await changeNodePath?.(" /new/node ");
  expect(plugin.updateSettings).toHaveBeenCalledWith({ nodePath: "/new/node" });

  const changeCliPath = render("Copilot CLI path");
  expect(setting.setDesc).toHaveBeenCalledWith("Leave empty to auto-detect. Executable: /cli/copilot");
  await changeCliPath?.(" /new/copilot ");
  expect(plugin.updateSettings).toHaveBeenCalledWith({ cliPath: "/new/copilot" });
  await control.onClick.mock.lastCall?.[0]();
  expect(plugin.service.reconnect).toHaveBeenCalledOnce();
  expect(tab.update).toHaveBeenCalledOnce();
});

it("shows a read-only connector snapshot in connection status", async () => {
  const { plugin, setting, control, render } = setup();
  render("Connection status");
  expect(control.setButtonText).toHaveBeenCalledWith("Check MCP and connectors");
  await control.onClick.mock.lastCall?.[0]();
  expect(plugin.service.connectorDiagnostics).toHaveBeenCalledOnce();
  expect(setting.descEl.createDiv).toHaveBeenCalledWith(expect.objectContaining({
    text: "Discovery: enabled · Authentication: user\nAccounts: 1 matching of 2 eligible · Services: 4 connected\n" +
      "Chat: disabled · MCP tools: allowed\nChat account: selected · Cloud servers: 1 (connected: 1)\n" +
      "Configured MCP servers: connected: 1, needs-auth: 1",
  }));
});

it("requires explicit consent and keeps the selected server and authorization origin out of copies", async () => {
  const { plugin, control, render, setting, writeText } = setup();
  const open = vi.fn();
  const start = vi.fn().mockResolvedValue({ origin: "https://example.invalid", open });
  plugin.service.mcpSignInServers.mockResolvedValue([{ name: "Docs", start }]);
  render("Connection status");
  await control.onClick.mock.lastCall?.[0]();
  expect(plugin.service.mcpSignInServers).not.toHaveBeenCalled();
  const click = (label: string) => {
    const button = Array.from(setting.descEl.querySelectorAll("button")).find(el => el.textContent === label);
    expect(button).toBeDefined();
    button!.click();
  };
  click("Sign in to MCP");
  await vi.waitFor(() => expect(setting.descEl).toHaveTextContent("Sign in to Docs"));
  expect(start).not.toHaveBeenCalled();
  click("Sign in to Docs");
  await vi.waitFor(() => expect(setting.descEl).toHaveTextContent("https://example.invalid"));
  expect(open).not.toHaveBeenCalled();
  await control.onClick.mock.calls.at(-2)?.[0]();
  expect(writeText.mock.calls[0][0]).not.toMatch(/Docs|example|test-user/);
  click("Open in browser");
  expect(open).toHaveBeenCalledWith(window);
  click("Cancel sign-in and reconnect");
  expect(plugin.service.reconnect).toHaveBeenCalledOnce();
});

it("suppresses sign-in under policy and ignores obsolete attempts", async () => {
  const { plugin, control, render, setting, tab } = setup();
  const result = await plugin.service.connectorDiagnostics();
  plugin.service.connectorDiagnostics.mockResolvedValueOnce({ ...result, mcpPolicyBlocked: true });
  render("Connection status");
  await control.onClick.mock.lastCall?.[0]();
  expect(setting.descEl).toHaveTextContent("policy blocks third-party MCP");
  expect(setting.descEl.querySelector("button")).toBeNull();
  await control.onClick.mock.lastCall?.[0]();
  tab.hide();
  setting.descEl.querySelector("button")!.click();
  expect(plugin.service.mcpSignInServers).not.toHaveBeenCalled();
});

it.each(["cached", "error", "empty"])("handles %s sign-in results without disclosing details", async (mode) => {
  const { plugin, control, render, setting } = setup();
  const start = mode === "cached" ? vi.fn().mockResolvedValue(null) : vi.fn().mockRejectedValue(Error("private"));
  plugin.service.mcpSignInServers.mockResolvedValue(mode === "empty" ? [] : [{ name: "Docs", start }]);
  render("Connection status");
  await control.onClick.mock.lastCall?.[0]();
  setting.descEl.querySelector("button")!.click();
  await Promise.resolve();
  setting.descEl.querySelector("button")?.click();
  await vi.waitFor(() => expect(setting.descEl).toHaveTextContent(/No browser needed|Could not start|No eligible/));
  expect(setting.descEl).not.toHaveTextContent("private");
});

it("shows a safe failure when connector diagnostics fail", async () => {
  const { plugin, setting, control, render } = setup();
  plugin.service.connectorDiagnostics.mockRejectedValue(new Error("secret"));
  render("Connection status");
  await control.onClick.mock.lastCall?.[0]();
  expect(setting.descEl.createDiv).toHaveBeenLastCalledWith(expect.objectContaining({ text: expect.stringContaining("MCP and connector check failed.") }));
  expect(setting.descEl.createDiv).not.toHaveBeenLastCalledWith(expect.objectContaining({ text: expect.stringContaining("secret") }));
});

it("renders per-server details but copies only the summary without the login or names", async () => {
  const { control, render, setting, writeText } = setup();
  render("Connection status");
  expect(control.setTooltip).not.toHaveBeenCalledWith("Copy connection status");
  await control.onClick.mock.lastCall?.[0]();
  const [mcp, cloud] = setting.descEl.querySelectorAll("details");
  expect(mcp).not.toHaveAttribute("open");
  expect(mcp.querySelector("summary")).toHaveTextContent("Configured MCP servers (2)");
  expect(Array.from(mcp.querySelectorAll("li"), (row) => row.textContent)).toEqual([
    "Sample MCP — connected · user", "<img> — needs-auth",
  ]);
  expect(mcp.querySelector("img")).toBeNull();
  expect(cloud.querySelector("summary")).toHaveTextContent("Cloud runtime servers (1)");
  expect(cloud.querySelector("li")).toHaveTextContent("Sample connector — connected");
  expect(control.setTooltip).toHaveBeenCalledWith("Copy connection status");
  const copy = control.onClick.mock.calls.at(-2)?.[0];
  await copy();
  expect(writeText).toHaveBeenCalledWith(
    "Connected · Copilot CLI 1.2.3\n" +
    "Discovery: enabled · Authentication: user\nAccounts: 1 matching of 2 eligible · Services: 4 connected\n" +
    "Chat: disabled · MCP tools: allowed\nChat account: selected · Cloud servers: 1 (connected: 1)\n" +
    "Configured MCP servers: connected: 1, needs-auth: 1",
  );
  expect(Notice).toHaveBeenCalledWith("Copied connection status");
  writeText.mockRejectedValueOnce(new Error("unavailable"));
  await copy();
  expect(Notice).toHaveBeenCalledWith("Could not copy connection status. Select the summary and copy it manually.");
});

it("clears stale details on recheck and distinguishes checked-empty from unchecked", async () => {
  const { plugin, control, render, setting } = setup();
  const initial = await plugin.service.connectorDiagnostics();
  render("Connection status");
  await control.onClick.mock.lastCall?.[0]();
  expect(setting.descEl.querySelectorAll("details")).toHaveLength(2);

  plugin.service.connectorDiagnostics.mockResolvedValueOnce({
    ...initial, sessionStatus: "error", cloudServers: undefined,
    mcpServers: [], mcpServerStates: {},
  });

  const recheck = control.onClick.mock.lastCall?.[0]();
  expect(setting.descEl.querySelectorAll("details")).toHaveLength(0);
  await recheck;
  const details = setting.descEl.querySelectorAll("details");
  expect(details).toHaveLength(1);
  expect(details[0]).toHaveTextContent("Configured MCP servers (0)None reported.");

  plugin.store.setState({ connection: "starting" });
  expect(setting.descEl.querySelectorAll("details")).toHaveLength(0);
});

it("lists user-configured MCP before a chat and explains how to see cloud runtime servers", async () => {
  const { plugin, control, render, setting, writeText } = setup();
  plugin.service.connectorDiagnostics.mockResolvedValueOnce({
    authType: "user", discovery: "enabled", catalog: "checked", connectedCount: 1,
    session: "no active chat", sessionStatus: "not-checked", mcpStatus: "user-config",
    mcpServers: [{ name: "Sample MCP", state: "unobserved", source: "user" }], mcpServerStates: { unobserved: 1 },
  });
  render("Connection status");
  await control.onClick.mock.lastCall?.[0]();
  expect(setting.descEl.querySelector("summary")).toHaveTextContent("User-configured MCP servers (1)");
  expect(setting.descEl.querySelector("li")).toHaveTextContent("Sample MCP — unobserved · user");
  expect(setting.descEl).toHaveTextContent("Cloud runtime servers: Send a message in Vault mode, then check again.");
  expect(setting.descEl.querySelector("button")).toBeNull();
  await control.onClick.mock.calls.at(-2)?.[0]();
  expect(writeText.mock.calls[0][0]).toContain("Configured MCP servers (user config): unobserved: 1");
  expect(writeText.mock.calls[0][0]).not.toContain("Sample MCP");
});

it("persists settings and refreshes the session when needed", async () => {
  const { plugin, control, render } = setup();
  await render("Connection timeout")?.(30);
  expect(plugin.updateSettings).toHaveBeenCalledWith({ connectTimeoutSeconds: 30 });

  await render("Use my Copilot configuration")?.(true);
  expect(plugin.updateSettings).toHaveBeenCalledWith({ loadUserConfig: true });
  expect(plugin.service.markSessionStale).toHaveBeenCalledOnce();

  await render("Use my Copilot configuration")?.(false);
  expect(plugin.updateSettings).toHaveBeenCalledWith({ loadUserConfig: false });
  expect(plugin.service.newChat).toHaveBeenCalledOnce();
  expect(plugin.service.reconnect).toHaveBeenCalledOnce();

  await render("GitHub cloud connectors (preview)")?.(true);
  expect(plugin.updateSettings).toHaveBeenCalledWith({ managedConnectors: true });
  expect(plugin.service.reconnect).toHaveBeenCalledOnce();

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

it("shows the same connection recovery links in Settings and updates path advice live", async () => {
  const { plugin, tab, setting, render } = setup();
  const error = classifyError(failure("cli-exited"), "connection");
  render("Connection status");
  plugin.store.setState({ connection: "error", connectionError: error, nodeVersion: "24.1.0" });
  expect(setting.setDesc).toHaveBeenCalledWith(expect.stringContaining(error.message));
  expect(setting.setDesc).toHaveBeenCalledWith(expect.stringContaining("Node.js 24.1.0"));
  expect(setting.controlEl.createEl).toHaveBeenCalledWith("a", expect.objectContaining({ text: "Report a bug",
    href: expect.stringContaining("error-kind=cli-exited") }));
  await render("Node.js path")?.("relative");
  expect(setting.setDesc).toHaveBeenCalledWith(expect.stringContaining("Enter the full path"));
  expect(setting.descEl.createEl).toHaveBeenCalledWith("a", expect.objectContaining({ href: expect.stringContaining("#nodejs-not-found-or-too-old") }));
  render("Support");
  expect(setting.controlEl.createEl).toHaveBeenCalledWith("a", expect.objectContaining({ text: "Open docs",
    href: expect.stringContaining("#troubleshooting") }));
  tab.hide();
  setting.setDesc.mockClear();
  plugin.store.setState({ connection: "ready", connectionError: undefined });
  expect(setting.setDesc).not.toHaveBeenCalled();
});
