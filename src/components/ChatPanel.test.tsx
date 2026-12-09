import { App, Component, TFile } from "../__mocks__/obsidian";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { classifyError, failure } from "../services/errors";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { ChatPanel } from "./ChatPanel";
import { PluginContext, type PluginContextValue } from "./context";

afterEach(cleanup);

function setup() {
  const app = new App();
  app.workspace.getActiveFile.mockReturnValue(new TFile("notes/Today.md"));
  const store = createChatStore({ connection: "ready", models: [{ value: "auto", label: "Auto", group: "auto" }] });
  const service = { send: vi.fn().mockResolvedValue(true), stop: vi.fn(), newChat: vi.fn(), setModel: vi.fn(), resolvePermission: vi.fn(), reconnect: vi.fn(), retry: vi.fn() };
  const context = {
    app, store, service, pluginVersion: "0.1.1", component: new Component(), settings: () => DEFAULT_SETTINGS,
    updateSettings: vi.fn(async () => {}), openSettings: vi.fn(),
  } as unknown as PluginContextValue;
  const view = render(<PluginContext.Provider value={context}><ChatPanel /></PluginContext.Provider>);
  return { app, store, service, view, context };
}

it("uses a suggestion as an editable draft and includes the active note", async () => {
  const user = userEvent.setup();
  const { service, app, view } = setup();
  await user.click(screen.getByRole("button", { name: /summarize the note/i }));
  expect(screen.getByRole("textbox")).toHaveValue("Summarize the note I have open");
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(service.send).toHaveBeenCalledWith("Summarize the note I have open", { includeActiveNote: true });
  view.unmount();
  expect(app.workspace.offref).toHaveBeenCalledOnce();
});

it("lets the user disable note context before sending", async () => {
  const user = userEvent.setup();
  const { service } = setup();
  await user.click(screen.getByRole("button", { name: "Today" }));
  await user.type(screen.getByRole("textbox"), "Question{Enter}");
  expect(service.send).toHaveBeenCalledWith("Question", { includeActiveNote: false });
});

it("shows connection failures and invokes reconnect", async () => {
  const user = userEvent.setup();
  const { store, service } = setup();
  const error = classifyError(failure("node-not-found"), "connection");
  store.setState({ connection: "error", connectionError: error });
  expect(await screen.findByText(error.message)).toBeInTheDocument();
  expect(screen.getByRole("textbox")).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Reconnect" }));
  expect(service.reconnect).toHaveBeenCalledOnce();
});

it.each([
  { button: "Deny", decision: "deny" },
  { button: "Allow", decision: "once" },
  { button: "Allow for this chat", decision: "session" },
])("routes $button to the current prompt", async ({ button, decision }) => {
  const user = userEvent.setup();
  const { store, service } = setup();
  store.setState({ permission: { id: "request-1", kind: "custom-tool", title: "Edit note", sessionKey: "tool:vault_edit_note" } });
  await user.click(await screen.findByRole("button", { name: button }));
  expect(service.resolvePermission).toHaveBeenCalledWith("request-1", decision);
});

it("offers setup docs and opens settings from the setup banner", async () => {
  const user = userEvent.setup();
  const { store, context } = setup();
  store.setState({ connection: "error", connectionError: classifyError(failure("cli-not-found"), "connection") });
  expect(await screen.findByRole("link", { name: "Open docs" })).toHaveAttribute("href", expect.stringContaining("#copilot-cli-not-found"));
  await user.click(screen.getByRole("button", { name: "Open settings" }));
  expect(context.openSettings).toHaveBeenCalledOnce();
});

it("shows incomplete responses and provides a private bug report link", async () => {
  const { store } = setup();
  const error = classifyError(new Error("Path /private/secret.md ghp_secret"), "turn");
  store.setState({
    cliVersion: "1.2.3", nodeVersion: "24.1.0", messages: [
      { id: "a", role: "assistant", content: "Partial answer.", toolCalls: [], incomplete: true },
      { id: "e", role: "error", content: error.message, toolCalls: [], error },
    ],
  });
  expect(await screen.findByText("Incomplete")).toBeVisible();
  const report = screen.getByRole<HTMLAnchorElement>("link", { name: "Report a bug" });
  expect(new URL(report.href).searchParams.get("error-kind")).toBe("unknown");
  expect(report.href).not.toMatch(/private|secret|Partial/);
  expect(screen.queryByText(/private|secret/)).toBeNull();
});

it("opens the model picker from a rate limit and retries the last prompt on request", async () => {
  const user = userEvent.setup();
  const { store, service } = setup();
  const error = classifyError(failure("rate-limited"), "turn");
  store.setState({ retryMessageId: "e", messages: [
    { id: "old", role: "error", content: "Older failure", toolCalls: [], error },
    { id: "e", role: "error", content: error.message, toolCalls: [], error },
  ] });
  await user.click(await screen.findByRole("button", { name: "Retry" }));
  expect(service.retry).toHaveBeenCalledExactlyOnceWith("e");
  await user.click(screen.getAllByRole("button", { name: "Switch model" })[1]);
  expect(screen.getByRole("listbox")).toBeVisible();
});

it("copies only approved diagnostics from an error row", async () => {
  const user = userEvent.setup();
  const clipboard = vi.spyOn(navigator.clipboard, "writeText");
  const { store } = setup();
  const error = classifyError(failure("quota-exhausted"), "turn");
  store.setState({ cliVersion: "1.2.3", nodeVersion: "24.1.0",
    messages: [{ id: "e", role: "error", content: error.message, toolCalls: [], error }] });
  expect(await screen.findByRole("link", { name: "Open billing" })).toHaveAttribute("href", "https://github.com/settings/billing");
  await user.click(screen.getByRole("button", { name: "Copy diagnostics" }));
  expect(clipboard).toHaveBeenCalledWith(expect.stringContaining("error-kind: quota-exhausted"));
  expect(clipboard).toHaveBeenCalledWith(expect.stringContaining("Copilot CLI 1.2.3, Node.js 24.1.0"));
});

it("keeps the draft in the composer when automatic reconnect fails", async () => {
  const user = userEvent.setup();
  const { store, service } = setup();
  store.setState({ connection: "error", connectionError: classifyError(failure("cli-exited"), "connection") });
  service.send.mockImplementationOnce(async () => {
    store.setState({ connection: "starting", connectionError: undefined });
    await Promise.resolve();
    store.setState({ connection: "error", connectionError: classifyError(failure("network"), "connection") });
    return false;
  });
  const input = screen.getByRole("textbox");
  await user.type(input, "Keep my draft{Enter}");
  expect(service.send).toHaveBeenCalledOnce();
  expect(input).toBeDisabled();
  expect(input).toHaveValue("Keep my draft");
  store.setState({ connection: "ready", connectionError: undefined });
  await user.click(await screen.findByRole("button", { name: "Send" }));
  expect(service.send).toHaveBeenLastCalledWith("Keep my draft", { includeActiveNote: true });
  expect(input).toHaveValue("");
});
