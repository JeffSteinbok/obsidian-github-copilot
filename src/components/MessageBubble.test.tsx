import { App, Component, MarkdownRenderer } from "obsidian";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createChatStore, type ChatMessage } from "../store/chatStore";
import { MessageBubble } from "./MessageBubble";
import { PluginContext, type PluginContextValue } from "./context";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(message: ChatMessage) {
  const app = new App();
  const replaceSelection = vi.fn();
  const workspace = app.workspace as typeof app.workspace & { activeEditor: { editor: { replaceSelection: typeof replaceSelection } } };
  workspace.activeEditor = { editor: { replaceSelection } };
  const context = { app, component: new Component(), store: createChatStore() } as unknown as PluginContextValue;
  render(<PluginContext.Provider value={context}><MessageBubble message={message} /></PluginContext.Provider>);
  return { app, replaceSelection };
}

it("renders completed tool details and inserts the response into the active note", async () => {
  const user = userEvent.setup();
  const { replaceSelection } = setup({
    id: "m", role: "assistant", content: "Answer", model: "Example",
    toolCalls: [{ id: "t", name: "vault_read_note", status: "done", args: { path: "note.md" }, result: "note content" }],
  });
  expect(await screen.findByText("Answer")).toBeInTheDocument();
  expect(screen.getByText("Read note · note.md")).toBeInTheDocument();
  await user.click(screen.getByText("Read note · note.md"));
  expect(screen.getByText("note content")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Insert into note" }));
  expect(replaceSelection).toHaveBeenCalledWith("Answer");
});

it("opens rendered internal links in the Obsidian workspace", async () => {
  const user = userEvent.setup();
  vi.spyOn(MarkdownRenderer, "render").mockImplementation(async (_app, _content, element) => {
    const link = document.createElement("a");
    link.className = "internal-link";
    link.textContent = "Related note";
    link.setAttribute("data-href", "Related note");
    element.appendChild(link);
  });
  const { app } = setup({ id: "m", role: "assistant", content: "[[Related note]]", toolCalls: [] });
  await user.click(await screen.findByText("Related note"));
  expect(app.workspace.openLinkText).toHaveBeenCalledWith("Related note", "", false);
});

it("copies a finished response", async () => {
  const user = userEvent.setup();
  setup({ id: "m", role: "assistant", content: "Answer", toolCalls: [] });
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await user.click(screen.getByRole("button", { name: "Copy" }));
  expect(writeText).toHaveBeenCalledWith("Answer");
});
