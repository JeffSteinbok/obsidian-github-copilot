import { App, Component, TFile } from "obsidian";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { ChatPanel } from "./ChatPanel";
import { PluginContext, type PluginContextValue } from "./context";

afterEach(cleanup);

function setup() {
  const app = new App();
  app.workspace.getActiveFile.mockReturnValue(new TFile("notes/Today.md"));
  const store = createChatStore({ connection: "ready", models: [{ value: "auto", label: "Auto", group: "auto" }] });
  const service = { send: vi.fn(), stop: vi.fn(), newChat: vi.fn(), setModel: vi.fn(), resolvePermission: vi.fn(), reconnect: vi.fn() };
  const context = {
    app, store, service, component: new Component(), settings: () => DEFAULT_SETTINGS,
    updateSettings: vi.fn(async () => {}), openSettings: vi.fn(),
  } as unknown as PluginContextValue;
  const view = render(<PluginContext.Provider value={context}><ChatPanel /></PluginContext.Provider>);
  return { app, store, service, view };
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

it("shows connection failures and invokes retry", async () => {
  const user = userEvent.setup();
  const { store, service } = setup();
  store.setState({ connection: "error", connectionError: "Unable to connect" });
  expect(await screen.findByText("Unable to connect")).toBeInTheDocument();
  expect(screen.getByRole("textbox")).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(service.reconnect).toHaveBeenCalledOnce();
});

it("routes a permission decision to the current prompt", async () => {
  const user = userEvent.setup();
  const { store, service } = setup();
  store.setState({ permission: { id: "request-1", kind: "write", title: "Edit note" } });
  await user.click(await screen.findByRole("button", { name: "Deny" }));
  expect(service.resolvePermission).toHaveBeenCalledWith("request-1", "deny");
});
