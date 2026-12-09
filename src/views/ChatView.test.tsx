import type { WorkspaceLeaf } from "obsidian";
import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../__mocks__/obsidian";
import type { PluginContextValue } from "../components/context";
import { COPILOT_ICON } from "../icons";
import { createChatStore } from "../store/chatStore";
import { DEFAULT_SETTINGS, VIEW_TYPE_COPILOT_VAULT } from "../types/settings";
import { ChatView } from "./ChatView";

it("mounts a connected chat in the view and removes its UI on close", async () => {
  const store = createChatStore();
  const service = {
    connect: vi.fn(async () => { store.setState({ connection: "ready" }); }),
    send: vi.fn(async () => true),
  };
  const context = {
    app: new App(), store, service, settings: () => DEFAULT_SETTINGS,
  } as unknown as Omit<PluginContextValue, "component">;
  const view = new ChatView({} as WorkspaceLeaf, context);
  const container = Object.assign(document.createElement("div"), {
    empty(this: HTMLElement) { this.replaceChildren(); },
    addClass(this: HTMLElement, name: string) { this.classList.add(name); },
  });
  view.containerEl.append(document.createElement("div"), container);
  document.body.append(view.containerEl);
  container.textContent = "Old content";

  try {
    expect(view.getViewType()).toBe(VIEW_TYPE_COPILOT_VAULT);
    expect(view.getDisplayText()).toBe("GitHub Copilot Vault Agent");
    expect(view.getIcon()).toBe(COPILOT_ICON);
    await act(() => view.onOpen());
    expect(container).toHaveClass("gcv-root");
    expect(screen.queryByText("Old content")).toBeNull();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "Question{Enter}");
    expect(service.send).toHaveBeenCalledWith("Question", { includeActiveNote: true });
    await act(() => view.onClose());
    expect(container).toBeEmptyDOMElement();
  } finally {
    await act(() => view.onClose());
    view.containerEl.remove();
  }
});
