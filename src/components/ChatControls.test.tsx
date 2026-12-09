import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatInput } from "./ChatInput";
import { ModelPicker } from "./ModelPicker";
import { PermissionPrompt } from "./PermissionPrompt";

afterEach(cleanup);

describe("chat input", () => {
  it("sends a message on Enter and retains Shift+Enter as a newline", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn().mockResolvedValue(true);
    render(<ChatInput busy={false} placeholder="Message" onSend={onSend} onStop={vi.fn()} />);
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
    const { rerender } = render(<ChatInput busy={false} disabled placeholder="Offline" onSend={onSend} onStop={onStop} />);
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    rerender(<ChatInput busy placeholder="Message" onSend={onSend} onStop={onStop} draft={{ text: "Draft", nonce: 1 }} />);
    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledOnce();
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("Draft");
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
    render(<ModelPicker options={options} value="" onChange={onChange} />);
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
      const { getByRole } = render(<ModelPicker options={options} value="" onChange={vi.fn()} />, {
        container: doc.body.appendChild(doc.createElement("div")),
      });
      fireEvent.click(getByRole("button"));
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
    render(<ModelPicker options={options} value="" onChange={onChange} />);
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
    const { rerender } = render(<PermissionPrompt prompt={prompt} onDecide={onDecide} />);
    expect(screen.getByText("notes/a.md")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow for this chat" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Deny" }));
    expect(onDecide).toHaveBeenCalledWith("deny");
    rerender(<PermissionPrompt prompt={{ ...prompt, sessionKey: "tool:vault_edit_note" }} onDecide={onDecide} />);
    await user.click(screen.getByRole("button", { name: "Allow for this chat" }));
    expect(onDecide).toHaveBeenCalledWith("session");
  });
});
