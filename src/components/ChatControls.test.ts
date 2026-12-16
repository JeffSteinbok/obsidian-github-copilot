import { fireEvent, screen, within } from "@testing-library/dom";
import { setTooltip } from "obsidian";
import { cleanup, mount } from "../__mocks__/mount";
import { installObsidianDom } from "../__mocks__/setup";
import userEvent from "@testing-library/user-event";
import { ChatInput } from "./ChatInput";
import { COPILOT_COLOR_ICON } from "../icons";
import { ModelPicker } from "./ModelPicker";
import { PermissionPrompt } from "./PermissionPrompt";

afterEach(cleanup);

describe("chat input", () => {
  it("sends a message on Enter and retains Shift+Enter as a newline", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn().mockResolvedValue(true);
    const { component } = mount((parent) => new ChatInput(parent, onSend, vi.fn()));
    component.update(false, false, "Message");
    const input = screen.getByRole("textbox", { name: "Message Copilot" });

    await user.type(input, "First{Shift>}{Enter}{/Shift}Second");
    expect(onSend).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("First\nSecond");
    expect(input).toHaveValue("");
  });

  it("disables sending when disconnected and offers stop while busy", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn().mockResolvedValue(true);
    const onStop = vi.fn();
    const { component } = mount((parent) => new ChatInput(parent, onSend, onStop));
    component.update(false, true, "Offline");
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    component.update(true, false, "Message");
    component.setDraft("Draft");
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledOnce();
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("Draft");
  });

  it("allows steering while a previous submission is pending and keeps stop available", async () => {
    const user = userEvent.setup();
    let finish!: (value: boolean) => void;
    let component!: ChatInput;
    const onSend = vi.fn().mockImplementationOnce(() => {
      component.update(true, false, "Steer the response…");
      return new Promise<boolean>((resolve) => { finish = resolve; });
    })
      .mockResolvedValue(true);
    const onStop = vi.fn();
    component = mount((parent) => new ChatInput(parent, onSend, onStop)).component;
    component.update(false, false, "Message");
    const input = screen.getByRole("textbox");
    await user.type(input, "First{Enter}");
    expect(input).toHaveValue("");
    await user.type(input, "Steer{Enter}");
    expect(onSend).toHaveBeenNthCalledWith(2, "Steer");
    expect(screen.getByRole("button", { name: "Stop" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Send steering message" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledOnce();
    finish(true);
  });
});

describe("model picker", () => {
  const options = [
    { value: "fusion:high", label: "Copilot Fusion · High", group: "fusion" as const },
    { value: "example", label: "Example Model", group: "model" as const, vendor: "Example" },
  ];

  it("filters and selects a model", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { component } = mount((parent) => new ModelPicker(parent, onChange));
    component.update(options, "", false);
    await user.click(screen.getByRole("button", { name: /default model/i }));
    await user.type(screen.getByPlaceholderText("Search models"), "example");
    expect(screen.queryByRole("option", { name: /high/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: /example model/i }));
    expect(onChange).toHaveBeenCalledWith("example");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("portals and dismisses the picker in its owning document", () => {
    const iframe = document.body.appendChild(document.createElement("iframe"));
    try {
      const doc = iframe.contentDocument!;
      installObsidianDom(iframe.contentWindow as Window & typeof globalThis);
      const container = doc.body.appendChild(doc.createElement("div"));
      const { component } = mount((parent) => new ModelPicker(parent, vi.fn()), container);
      component.update(options, "", false);
      fireEvent.click(within(container).getByRole("button"));
      expect(doc.querySelector('[role="listbox"]')).toBeInTheDocument();
      expect(screen.queryByRole("listbox")).toBeNull();
      fireEvent.mouseDown(doc.body);
      expect(doc.querySelector('[role="listbox"]')).toBeNull();
    } finally {
      cleanup();
      iframe.remove();
    }
  });

  it("closes on Escape without selecting", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { component } = mount((parent) => new ModelPicker(parent, onChange));
    component.update(options, "", false);
    await user.click(screen.getByRole("button", { name: /default model/i }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("permission prompt", () => {
  it("only offers chat-wide approval when a session key exists", async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn();
    const prompt = { id: "p", title: "Edit note", kind: "custom-tool", detail: "notes/a.md" };
    const { unmount } = mount((parent) => new PermissionPrompt(parent, prompt, onDecide));
    expect(screen.getByText("notes/a.md")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow for this chat" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Deny" }));
    expect(onDecide).toHaveBeenCalledWith("deny");
    unmount();
    mount((parent) => new PermissionPrompt(parent, { ...prompt, sessionKey: "tool:vault_edit_note" }, onDecide));
    await user.click(screen.getByRole("button", { name: "Allow for this chat" }));
    expect(onDecide).toHaveBeenCalledWith("session");
  });
});

it("shows selected Fusion models, their badges, and an empty search before restoring the default", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { component, unmount } = mount((parent) => new ModelPicker(parent, onChange));
  component.update([
    { value: "auto", label: "Auto", group: "auto", description: "Automatic selection" },
    { value: "fusion:high", label: "Copilot Fusion · High", group: "fusion", badge: "Premium requests", description: "More capability" },
    { value: "ungrouped", label: "Ungrouped", group: "model" },
  ], "fusion:high", false);
  const trigger = screen.getByRole("button", { name: /copilot fusion/i });
  expect(trigger).toHaveClass("gcv-chip--fusion");
  await user.click(trigger);
  expect(screen.getByText("Copilot Fusion")).toBeVisible();
  const selected = screen.getByRole("option", { name: /copilot fusion · high/i });
  expect(selected).toHaveAttribute("aria-selected", "true");
  expect(setTooltip).toHaveBeenCalledWith(selected, "Copilot Fusion · High — More capability", { placement: "top" });
  expect(selected.querySelector(".gcv-option__label")?.firstElementChild).toHaveClass("gcv-option__check");
  const unselected = screen.getByRole("option", { name: /use copilot's default model/i });
  expect(unselected).toHaveAttribute("aria-selected", "false");
  expect(unselected.querySelector(".gcv-option__label")?.firstElementChild).toHaveClass("gcv-option__check");
  expect(screen.getByTitle("Premium requests")).toBeVisible();
  expect(screen.getByText("Automatic selection")).toBeVisible();
  expect(screen.getByText("Models")).toBeVisible();
  const search = screen.getByPlaceholderText("Search models");
  await user.type(search, "missing");
  expect(screen.getByText("No models match “missing”.")).toBeVisible();
  await user.clear(search);
  await user.click(screen.getByRole("option", { name: /use copilot's default model/i }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith("");
  await user.click(trigger);
  expect(screen.getByRole("listbox")).toBeVisible();
  unmount();
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("replaces the send icon on repeated busy transitions", () => {
  const { component } = mount((parent) => new ChatInput(parent, vi.fn(), vi.fn()));
  for (const busy of [false, true, false, true, false]) {
    component.update(busy, false, "Message");
    const button = screen.getByRole("button", { name: busy ? "Stop" : "Send" });
    const icons = button.querySelectorAll("svg");
    expect(icons).toHaveLength(1);
    expect(icons[0]).toHaveAttribute("data-icon", busy ? "square" : "arrow-up");
  }
});

it("replaces the model icon while keeping one chevron across Fusion transitions", () => {
  const options = [{ value: "fusion:high", label: "Copilot Fusion · High", group: "fusion" as const }];
  const { component } = mount((parent) => new ModelPicker(parent, vi.fn()));
  for (const value of ["", "fusion:high", "", "fusion:high", ""]) {
    component.update(options, value, false);
    const icons = screen.getByRole("button").querySelectorAll("svg");
    expect(Array.from(icons, (icon) => icon.getAttribute("data-icon"))).toEqual([
      COPILOT_COLOR_ICON,
      "chevron-down",
    ]);
  }
});

it("shows provider-specific model icons and keeps the full selected model name available", () => {
  const options = [
    { value: "gemini-4-ne", label: "Gemini 4 New Example", group: "model" as const, vendor: "Google" },
    { value: "claude-sonnet", label: "Claude Sonnet", group: "model" as const, vendor: "Anthropic" },
    { value: "gpt-6", label: "GPT-6", group: "model" as const, vendor: "OpenAI" },
    { value: "grok-5", label: "Grok 5", group: "model" as const, vendor: "xAI" },
    { value: "unknown", label: "Unknown", group: "model" as const, vendor: "Other" },
  ];
  const { component } = mount((parent) => new ModelPicker(parent, vi.fn()));
  for (const [value, icon] of [
    ["gemini-4-ne", "gemini"], ["claude-sonnet", "claude"], ["gpt-6", "openai"], ["grok-5", "xai"], ["unknown", ""],
  ]) {
    component.update(options, value, false);
    const option = options.find((item) => item.value === value)!;
    const button = screen.getByRole("button", { name: option.label });
    expect(setTooltip).toHaveBeenLastCalledWith(button, option.label, { placement: "top" });
    expect(button.querySelector("svg")).toHaveAttribute("data-icon", icon ? `gcv-provider-${icon}` : "cpu");
  }
});

it("updates the selected model tooltip with the full name and description", () => {
  const options = [
    { value: "fusion:max", label: "Copilot Fusion · Max", description: "Maximum capability", group: "fusion" as const },
  ];
  const { component } = mount((parent) => new ModelPicker(parent, vi.fn()));
  component.update(options, "fusion:max", false);
  const trigger = screen.getByRole("button", { name: "Copilot Fusion · Max — Maximum capability" });
  expect(setTooltip).toHaveBeenLastCalledWith(trigger, "Copilot Fusion · Max — Maximum capability", { placement: "top" });
  expect(trigger.querySelector("svg")).toHaveAttribute("data-icon", COPILOT_COLOR_ICON);
  component.update([], "", true);
  expect(setTooltip).toHaveBeenLastCalledWith(trigger, "Loading models…", { placement: "top" });
});
