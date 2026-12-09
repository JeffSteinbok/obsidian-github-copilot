import { App, Component, MarkdownRenderer } from "obsidian";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createChatStore, type ChatMessage } from "../store/chatStore";
import { Markdown } from "./Markdown";
import { MessageBubble } from "./MessageBubble";
import { PluginContext, type PluginContextValue } from "./context";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(message: ChatMessage, container?: HTMLElement) {
  const app = new App();
  const replaceSelection = vi.fn();
  const workspace = app.workspace as typeof app.workspace & { activeEditor: { editor: { replaceSelection: typeof replaceSelection } } };
  workspace.activeEditor = { editor: { replaceSelection } };
  const context = { app, component: new Component(), store: createChatStore() } as unknown as PluginContextValue;
  render(<PluginContext.Provider value={context}><MessageBubble message={message} /></PluginContext.Provider>, { container });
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
  const { app } = setup({ id: "m", role: "assistant", content: "[[Related note#Heading|Open note]]", toolCalls: [] });
  await user.click(screen.getByRole("link", { name: "Open note" }));
  expect(app.workspace.openLinkText).toHaveBeenCalledWith("Related note#Heading", "", false);
});

it("opens wikilinks rendered in a popout from the main window's DOM realm", () => {
  const iframe = document.createElement("iframe");
  document.body.appendChild(iframe);
  try {
    const popout = iframe.contentWindow as Window & typeof globalThis;
    const { app } = setup({
      id: "m", role: "assistant", content: "[[Related note#Heading|Open note]]", toolCalls: [],
    }, popout.document.body.appendChild(popout.document.createElement("div")));
    const link = popout.document.querySelector("a.internal-link");
    expect(link).toBeInstanceOf(window.Element);
    expect(link).not.toBeInstanceOf(popout.Element);
    const click = new popout.MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    link?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(app.workspace.openLinkText).toHaveBeenCalledWith("Related note#Heading", "", true);
  } finally {
    cleanup();
    iframe.remove();
  }
});

it("copies a finished response", async () => {
  const user = userEvent.setup();
  setup({ id: "m", role: "assistant", content: "Answer", toolCalls: [] });
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await user.click(screen.getByRole("button", { name: "Copy" }));
  expect(writeText).toHaveBeenCalledWith("Answer");
});

it("renders code as text without handing assistant output to Obsidian processors", () => {
  const content = "```dataviewjs\n1\n```\n\n`$= 1` and **bold**";
  setup({ id: "m", role: "assistant", content, toolCalls: [] });
  expect(document.querySelector("pre code")).toHaveTextContent("1");
  expect(document.querySelector("p code")).toHaveTextContent("$= 1");
  expect(document.querySelector("strong")).toHaveTextContent("bold");
  expect(MarkdownRenderer.render).not.toHaveBeenCalled();
});

it("strips raw HTML and renders remote images as links without loading them", () => {
  const content = [
    '<iframe src="https://example.com"></iframe><object data="https://example.com"></object><embed src="https://example.com">',
    '<img src="https://example.com/raw.png" onerror="alert(1)"> <b>Plain</b>',
    "![Chart](https://example.com/chart.png) ![Other](//example.com/other.png)",
    "[Bad link](javascript:alert%281%29) ![Local](local.png)",
  ].join("\n\n");
  setup({ id: "m", role: "assistant", content, toolCalls: [] });
  expect(document.querySelector("iframe, object, embed, img, b, [onerror]")).toBeNull();
  const chart = screen.getByRole("link", { name: "View image: Chart" });
  expect(chart).toHaveAttribute("href", "https://example.com/chart.png");
  expect(chart).toHaveAttribute("rel", "noopener noreferrer");
  expect(screen.getByRole("link", { name: "View image: Other" })).toHaveAttribute("href", "https://example.com/other.png");
  expect(screen.queryByRole("link", { name: "Bad link" })).toBeNull();
});

it("batches streaming markdown updates and renders final content immediately", () => {
  vi.useFakeTimers();
  try {
    const context = { app: new App() } as unknown as PluginContextValue;
    const markdown = (content: string, streaming: boolean) =>
      <PluginContext.Provider value={context}><Markdown content={content} streaming={streaming} /></PluginContext.Provider>;
    const { rerender, unmount } = render(markdown("First", true));
    act(() => vi.advanceTimersByTime(60));
    rerender(markdown("Latest stream", true));
    expect(screen.queryByText("Latest stream")).toBeNull();
    act(() => vi.advanceTimersByTime(40));
    expect(screen.getByText("Latest stream")).toBeInTheDocument();
    rerender(markdown("Pending", true));
    rerender(markdown("Final **answer**", false));
    expect(screen.getByText("answer")).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    rerender(markdown("Unmounted", true));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
