import { CopilotService } from "../services/CopilotService";
import { Notice } from "obsidian";
import { App, Menu, TFile } from "../__mocks__/obsidian";
import { screen } from "@testing-library/dom";
import { cleanup, mount } from "../__mocks__/mount";
import userEvent from "@testing-library/user-event";
import { classifyError, failure } from "../services/errors";
import { createChatStore, type ChatMessage } from "../store/chatStore";
import { DEFAULT_SETTINGS } from "../types/settings";
import { ChatPanel } from "./ChatPanel";
import { type PluginContextValue } from "./context";

vi.mock("obsidian", async (importOriginal) => ({
  ...await importOriginal<typeof import("../__mocks__/obsidian")>(),
  Notice: vi.fn(function () {}),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.mocked(Notice).mockClear();
});

function setup(agentMode = false) {
  const app = new App();
  app.workspace.getActiveFile.mockReturnValue(new TFile("notes/Today.md"));
  const store = createChatStore({ connection: "ready", models: [{ value: "auto", label: "Auto", group: "auto" }] });
  const service = { send: vi.fn().mockResolvedValue(true), stop: vi.fn(), newChat: vi.fn(), setModel: vi.fn(), resolvePermission: vi.fn(), reconnect: vi.fn(), retry: vi.fn() };
  const context = {
    app, store, service, pluginVersion: "0.1.1", settings: () => ({ ...DEFAULT_SETTINGS, agentMode }),
    updateSettings: vi.fn(async () => {}), openSettings: vi.fn(),
  } as unknown as PluginContextValue;
  const view = mount((container) => new ChatPanel(container, context));
  return { app, store, service, view, context };
}

it("explains when ACP models will load and when they are unavailable", () => {
  const { store } = setup(true);
  store.setState({ models: [] });
  expect(screen.getByRole("button", { name: "Start a chat to load models" })).toBeDisabled();
  store.setState({ messages: [{ id: "u", role: "user", content: "Hello", toolCalls: [] }] });
  expect(screen.getByRole("button", { name: "Models unavailable" })).toBeDisabled();
});

it("uses a suggestion as an editable draft and includes the active note", async () => {
  const user = userEvent.setup();
  const { service, app, view } = setup();
  expect(screen.queryByRole("button", { name: "Suggest related notes I should link from this one" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Find my notes about" })).toBeVisible();
  expect(screen.getByRole("button", { name: "List the open action items in this note" })).toBeVisible();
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

it("routes header controls and saves the selected model", async () => {
  const user = userEvent.setup();
  const { service, context, store } = setup();
  store.setState({ messages: [{ id: "u", role: "user", content: "Hello", toolCalls: [] }] });
  await user.click(screen.getByRole("button", { name: "New chat" }));
  expect(service.newChat).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: /default model/i }));
  await user.click(screen.getByRole("option", { name: "Auto" }));
  expect(context.updateSettings).toHaveBeenCalledWith({ model: "auto" });
  expect(service.setModel).toHaveBeenCalledWith("auto");
});

it("opens plugin settings from the more options menu", async () => {
  const { context } = setup();
  expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole("button", { name: "More options" }));
  const settings = Menu.last?.items.find((item) => item.title === "Settings");
  expect(settings).toBeDefined();
  settings?.onClick?.();
  expect(context.openSettings).toHaveBeenCalledOnce();
  expect(Menu.last?.items.some((item) => item.title === "Copy diagnostics")).toBe(true);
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

it("shows a quiet connection status until Copilot is ready", () => {
  const { store } = setup();
  store.setState({ connection: "starting" });
  const status = screen.getByText("Connecting…");
  expect(status.closest(".gcv-header")).toBeInTheDocument();
  expect(status).toHaveAttribute("aria-live", "polite");
  expect(document.querySelector(".gcv-panel .gcv-spin")).toBeNull();
  store.setState({ connection: "ready" });
  expect(screen.queryByText("Connecting…")).toBeNull();
});

it("keeps the empty welcome at the top while preserving pinned chat and permission scrolling", () => {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(315);
  const { store } = setup();
  const scroller = document.querySelector<HTMLElement>(".gcv-messages")!;
  Object.defineProperty(scroller, "clientHeight", { value: 100 });
  expect(scroller.scrollTop).toBe(0);

  scroller.dispatchEvent(new Event("scroll"));
  store.setState({ permission: { id: "p", kind: "custom-tool", title: "Edit note" } });
  expect(scroller.scrollTop).toBe(315);
  store.setState({ permission: undefined });
  expect(scroller.scrollTop).toBe(0);

  const message: ChatMessage = { id: "u", role: "user", content: "Question", toolCalls: [] };
  store.setState({ messages: [message] });
  expect(scroller.scrollTop).toBe(315);
  scroller.scrollTop = 25;
  scroller.dispatchEvent(new Event("scroll"));
  store.setState({ messages: [{ ...message, content: "Updated" }] });
  expect(scroller.scrollTop).toBe(25);
  store.setState({ messages: [] });
  expect(scroller.scrollTop).toBe(0);
  scroller.dispatchEvent(new Event("scroll"));
  store.setState({ messages: [message] });
  expect(scroller.scrollTop).toBe(315);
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
  const report = screen.getByRole("link", { name: "Report a bug" }) as HTMLAnchorElement;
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

it("updates only changed chat rows through tool and markdown streaming, then clears the turn", async () => {
  const user = userEvent.setup();
  const { store, service } = setup();
  const userMessage = { id: "u", role: "user", content: "Question", toolCalls: [] } as const;
  const tool = { id: "t", name: "vault_search", status: "running", args: { query: "work" } } as const;
  const assistant: ChatMessage = { id: "a", role: "assistant", content: "", reasoning: "Looking up", streaming: true, toolCalls: [tool] };
  const more = screen.getByRole("button", { name: "More options" });
  const welcome = screen.getByRole("heading");
  store.setState({ busy: true, messages: [{ ...userMessage, toolCalls: [] }, assistant] });
  const userRow = screen.getByText("Question");
  const reasoning = screen.getByText("Reasoning");
  const toolSummary = screen.getByText("Searched vault · work");
  const toolDetails = toolSummary.closest("details");
  const timer = screen.getByRole("timer", { name: "Working…" });
  await user.click(reasoning);
  await user.click(toolSummary);
  await user.click(screen.getByRole("button", { name: "Stop" }));
  expect(service.stop).toHaveBeenCalledOnce();
  expect(welcome).not.toBeInTheDocument();

  const error = classifyError(failure("network"), "turn");
  const finishedTool = { ...tool, status: "failed", error, result: "Search unavailable" } as const;
  store.setState({ messages: [store.getState().messages[0], {
    ...assistant, reasoning: "Lookup finished", content: "Partial", status: "Responding", toolCalls: [finishedTool],
  }] });
  expect(screen.getByText("Question")).toBe(userRow);
  expect(screen.getByText("Reasoning")).toBe(reasoning);
  expect(screen.getByText("Lookup finished")).toBeVisible();
  expect(screen.getByText("Searched vault · work")).toBe(toolSummary);
  expect(screen.getByText("Search unavailable").closest("details")).toBe(toolDetails);
  expect(screen.getByText("Search unavailable")).toBeVisible();
  expect(screen.getByRole("timer", { name: "Responding" })).toBe(timer);
  expect(screen.getByRole("button", { name: "More options" })).toBe(more);

  store.setState({ busy: false, messages: [store.getState().messages[0], {
    ...assistant, reasoning: undefined, toolCalls: [], content: "Final **answer**", streaming: false, model: "Example",
  }] });
  expect(screen.getByText("answer")).toBeVisible();
  expect(screen.getByText("Example")).toBeVisible();
  expect(timer).not.toBeInTheDocument();
  expect(toolDetails).not.toBeInTheDocument();
  expect(reasoning).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Copy" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "New chat" }));
  expect(service.newChat).toHaveBeenCalledOnce();
  store.setState({ messages: [] });
  expect(screen.getByRole("heading")).toHaveTextContent("How can I help with your vault?");
  expect(screen.getByRole("button", { name: "New chat" })).toBeDisabled();
});

it("shows one expandable step group, collapses it after the response, and lets it be reopened", async () => {
  const user = userEvent.setup();
  const { store } = setup();
  const message: ChatMessage = {
    id: "a", role: "assistant", content: "", reasoning: "Thinking", streaming: true,
    toolCalls: [{ id: "t", name: "vault_list", status: "done" }],
  };
  store.setState({ busy: true, messages: [message] });
  const summary = screen.getByText("2 steps");
  const group = summary.closest("details")!;
  expect(group).toHaveAttribute("open");
  expect(screen.getByText("Listed folder")).toBeVisible();
  expect(screen.getByPlaceholderText("Steer the response…")).toBeEnabled();
  store.setState({ busy: false, messages: [{ ...message, content: "Answer", streaming: false }] });
  expect(group).not.toHaveAttribute("open");
  expect(screen.getByText("Listed folder")).not.toBeVisible();
  expect(screen.getByText("Answer")).toBeVisible();
  await user.click(summary);
  expect(screen.getByText("Listed folder")).toBeVisible();
  await user.click(summary);
  expect(screen.getByText("Listed folder")).not.toBeVisible();
});

it("places connection, stall, and permission notices around the messages and removes each independently", async () => {
  const user = userEvent.setup();
  const { app, store, service } = setup();
  const workspaceListener = app.workspace.on.mock.calls[0][1];
  workspaceListener(null);
  expect(screen.getByRole("button", { name: "No note open" })).toBeVisible();
  workspaceListener(new TFile("notes/Next.md"));
  expect(screen.getByRole("button", { name: "Next" })).toBeVisible();
  const stalled = { ...classifyError(failure("network"), "turn"), actions: ["stop", "new-chat"] as const };
  const permission = { id: "p", title: "Edit note", kind: "custom-tool" };
  store.setState({ connection: "starting", permission });
  expect(screen.getByText("Connecting…")).toBeVisible();
  expect(screen.getByRole("button", { name: /summarize the note/i })).toBeDisabled();
  const prompt = screen.getByRole("alertdialog");
  store.setState({ stalled: { ...stalled, actions: [...stalled.actions] }, messages: [
    { id: "x", role: "notice", content: "A plain notice", toolCalls: [] },
    { id: "y", role: "error", content: "A plain error", toolCalls: [] },
  ] });
  const scroller = prompt.parentElement!;
  expect(Array.from(scroller.children)).toEqual([
    screen.getByText("A plain notice").parentElement,
    screen.getByText("A plain error").parentElement,
    screen.getByRole("status"),
    prompt,
  ]);
  await user.click(screen.getByRole("button", { name: "Stop" }));
  expect(service.stop).toHaveBeenCalledOnce();
  store.setState({ connection: "ready", stalled: undefined, permission: undefined, messages: [
    { id: "y", role: "error", content: "Updated error", toolCalls: [] },
    { id: "x", role: "user", content: "Replacement row", toolCalls: [] },
  ] });
  expect(screen.getByText("Updated error").parentElement).toBe(scroller.firstElementChild);
  expect(screen.getByText("Replacement row").parentElement).toBe(scroller.lastElementChild);
  expect(screen.queryByRole("status")).toBeNull();
  expect(prompt).not.toBeInTheDocument();
  expect(screen.queryByText("Connecting…")).toBeNull();
});

it("replaces the note chip icon across repeated context toggles", async () => {
  const user = userEvent.setup();
  setup();
  const chip = screen.getByRole("button", { name: "Today" });
  for (const enabled of [true, false, true, false]) {
    expect(chip).toHaveAttribute("aria-pressed", String(enabled));
    const icons = chip.querySelectorAll("svg");
    expect(icons).toHaveLength(1);
    expect(icons[0]).toHaveAttribute("data-icon", enabled ? "file-text" : "file-x");
    await user.click(chip);
  }
});

it("shows the unaffiliated plugin disclosure", () => {
  setup();
  expect(screen.getByText("Unofficial Copilot plugin · Not affiliated with GitHub or Microsoft")).toBeVisible();
});

it("groups only consecutive successful vault activity in each historical reply", async () => {
  const user = userEvent.setup();
  const { store } = setup();
  const search = { id: "s", name: "vault_search", status: "done", args: { query: "orbit" } } as const;
  const read = { id: "r", name: "vault_read_note", status: "done", args: { path: "Moon.md" }, result: "Lunar sample" } as const;
  store.setState({ messages: [
    { id: "first", role: "assistant", content: "First answer", toolCalls: [
      search, read,
      { ...search, id: "failure", status: "failed", args: { query: "cloud" } },
      { ...read, id: "a" }, { ...read, id: "b" },
      { id: "write", name: "vault_edit_note", status: "declined" },
      { ...search, id: "c" }, { id: "other", name: "vault_list", status: "done" }, { ...read, id: "d" },
    ] },
    { id: "second", role: "assistant", content: "Second answer", toolCalls: [
      { ...search, id: "e" }, { ...search, id: "f" },
    ] },
  ] });
  await user.click(screen.getByText("9 steps"));
  await user.click(screen.getByText("2 steps"));
  const summary = screen.getByText("1 vault search · 1 note read");
  expect(summary.tagName).toBe("SUMMARY");
  expect(summary.closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("Searched vault · cloud")).toBeVisible();
  expect(screen.getByText("2 notes read")).toBeVisible();
  expect(screen.getByText(/You declined/)).toBeVisible();
  expect(screen.getByText("Listed folder")).toBeVisible();
  expect(screen.getByText("2 vault searches")).toBeVisible();
  expect(screen.getByText("Second answer")).toBeVisible();
  const firstRead = screen.getAllByText("Read note · Moon.md")[0];
  expect(firstRead).not.toBeVisible();
  await user.click(summary);
  expect(firstRead).toBeVisible();
  await user.click(firstRead);
  expect(screen.getAllByText(/"path": "Moon.md"/)[0]).toBeVisible();
  expect(screen.getAllByText("Lunar sample")[0]).toBeVisible();
  expect(screen.getByText("2 notes read").closest("details")).not.toHaveAttribute("open");
});

it.each(["row", "composer"])("keeps focus on the %s when a second vault search finishes", (target) => {
  const { store } = setup();
  const first = { id: "a", name: "vault_search", status: "done", args: { query: "orbit" } } as const;
  const second = { id: "b", name: "vault_search", args: { query: "moon" } };
  const message: ChatMessage = { id: "reply", role: "assistant", streaming: true, content: "",
    toolCalls: [first, { ...second, status: "running" }] };
  store.setState({ messages: [message], busy: true });
  const row = screen.getByText("Searched vault · orbit").closest("summary")!;
  const focused = target === "row" ? row : screen.getByRole("textbox");
  focused.focus();
  expect(focused).toHaveFocus();

  store.setState({ messages: [{ ...message, toolCalls: [first, { ...second, status: "done" }] }] });
  const group = screen.getByText("2 vault searches").closest("details")!;
  expect(group).toContainElement(row);
  expect(focused).toHaveFocus();
  expect(group.open).toBe(target === "row");
  if (target === "row") expect(row).toBeVisible();
});

it("keeps focus on the summary of a collapsed group when it joins an open group", () => {
  const { store } = setup();
  const search = { name: "vault_search", status: "done" } as const;
  const calls = ["a", "b", "c", "d", "e"].map((id) => ({ ...search, id }));
  const message: ChatMessage = { id: "reply", role: "assistant", streaming: true, content: "",
    toolCalls: calls.map((call) => call.id === "c" ? { ...call, status: "running" } : call) };
  store.setState({ messages: [message] });
  const [first, second] = screen.getAllByText("2 vault searches");
  first.click();
  second.focus();
  store.setState({ messages: [{ ...message, toolCalls: calls }] });
  expect(screen.getByText("5 vault searches")).toHaveFocus();
  expect(second.closest("details")).toHaveAttribute("open");
});

it("keeps an expanded run and its details when parallel tools finish and preserves a later collapse", async () => {
  const user = userEvent.setup();
  const { store } = setup();
  const search = { id: "s", name: "vault_search", status: "done" } as const;
  const read = { id: "r", name: "vault_read_note", status: "done", result: "Sample" } as const;
  const pending = { ...search, id: "p", status: "running", args: { query: "rocks" } } as const;
  const message: ChatMessage = { id: "a", role: "assistant", streaming: true, content: "", toolCalls: [
    { ...search, id: "a" }, { ...search, id: "b" }, pending, search, read,
  ] };
  store.setState({ messages: [message], busy: true, permission: { id: "p", title: "Edit note", kind: "custom-tool" } });
  expect(screen.getByText("Searched vault · rocks")).toBeVisible();
  expect(screen.getByRole("button", { name: "Deny" })).toBeVisible();
  const summary = screen.getByText("1 vault search · 1 note read");
  await user.click(summary);
  const detail = screen.getByText("Read note");
  await user.click(detail);
  const completed = message.toolCalls.map((call) => ({ ...call, status: "done" as const }));
  store.setState({ messages: [{ ...message, toolCalls: completed }] });
  expect(screen.getByText("4 vault searches · 1 note read")).toBe(summary);
  expect(screen.queryByText("2 vault searches")).toBeNull();
  expect(screen.getByText("Read note")).toBe(detail);
  expect(screen.getByText("Sample")).toBeVisible();
  await user.click(summary);
  store.setState({ messages: [{ ...message, streaming: false, content: "Answer", toolCalls: [...completed, { ...read, id: "last" }] }] });
  expect(screen.getByText("4 vault searches · 2 notes read")).toBe(summary);
  expect(detail).not.toBeVisible();
  expect(screen.getByText("Answer")).toBeVisible();
  store.setState({ messages: [{ ...message, toolCalls: [pending] }] });
  expect(summary).not.toBeInTheDocument();
  expect(screen.getByText("Searched vault · rocks")).toBeVisible();
});

it("replaces each tool status icon while preserving its summary", () => {
  const { store } = setup();
  const states = [
    ["running", "loader"],
    ["done", "check-circle-2"],
    ["running", "loader"],
    ["failed", "x-circle"],
  ] as const;
  store.setState({ messages: [{
    id: "a", role: "assistant", content: "", toolCalls: [{ id: "t", name: "vault_search", status: "running" }],
  }] });
  const summary = screen.getByText("Searched vault").closest("summary")!;
  for (const [status, icon] of states) {
    store.setState({ messages: [{
      id: "a", role: "assistant", content: "", toolCalls: [{ id: "t", name: "vault_search", status }],
    }] });
    expect(screen.getByText("Searched vault").closest("summary")).toBe(summary);
    const icons = summary.querySelectorAll("svg");
    expect(icons).toHaveLength(1);
    expect(icons[0]).toHaveAttribute("data-icon", icon);
  }
});

it("shows a declined write without a bug report and still reports subsequent failures", async () => {
  const { store, context } = setup();
  const service = new CopilotService(context.app, store, context.settings);
  const base = { id: "event", timestamp: "2026-01-01T00:00:00Z", parentId: null };
  function finishTool(toolCallId: string, code: string) {
    service.onEvent({ ...base, type: "tool.execution_start", data: {
      toolCallId, toolName: "vault_append_note", arguments: { path: "note.md" },
    } });
    service.onEvent({ ...base, type: "tool.execution_complete", data: {
      toolCallId, success: false, error: { code, message: "Permission denied" },
    } });
    service.onEvent({ ...base, ephemeral: true, type: "session.idle", data: { aborted: true } });
  }

  finishTool("decline", "rejected");
  await userEvent.setup().click(screen.getByText("1 step"));
  await userEvent.setup().click(screen.getByText("You declined · Append to a note · note.md"));
  expect(screen.queryByText("A Copilot tool failed.")).not.toBeInTheDocument();
  expect(screen.queryByText("Report a bug")).not.toBeInTheDocument();
  expect(screen.queryByText("Incomplete")).not.toBeInTheDocument();

  finishTool("failure", "EACCES");
  await userEvent.setup().click(screen.getAllByText("1 step")[1]);
  await userEvent.setup().click(screen.getByText("Appended to note · note.md"));
  expect(screen.getByText("A Copilot tool failed.")).toBeVisible();
  expect(screen.getByText("Permission denied")).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Copilot reported an unexpected error.");
});

it("shows the running plugin version and copies only allowlisted diagnostics from the menu", async () => {
  const user = userEvent.setup();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const { store } = setup();
  store.setState({ cliVersion: "1.2.3", login: "private-user", messages: [{ id: "u", role: "user", content: "secret chat", toolCalls: [] }] });
  expect(screen.getByText("v0.1.1")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "More options" }));
  Menu.last?.items.find((item) => item.title === "Copy diagnostics")?.onClick?.();
  await vi.waitFor(() => expect(Notice).toHaveBeenCalledWith("Copied Copilot diagnostics"));
  expect(writeText).toHaveBeenCalledExactlyOnceWith("plugin-version: 0.1.1\nobsidian-version: 1.14.4");
});

it("reports a failed diagnostics copy", async () => {
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
  setup();
  await user.click(screen.getByRole("button", { name: "More options" }));
  Menu.last?.items[0].onClick?.();
  await vi.waitFor(() => expect(Notice).toHaveBeenCalledWith("Could not copy Copilot diagnostics"));
});
