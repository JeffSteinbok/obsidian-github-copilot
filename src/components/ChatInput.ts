import { Component } from "obsidian";
import { createIcon, replaceIcon } from "./Icon";

export class ChatInput extends Component {
  readonly el: HTMLDivElement;
  readonly controls: HTMLDivElement;
  private readonly input: HTMLTextAreaElement;
  private readonly button: HTMLButtonElement;
  private readonly icon: HTMLSpanElement;
  private busy = false;
  private submitting = false;

  constructor(parent: HTMLElement, private readonly onSend: (text: string) => Promise<boolean>, onStop: () => void) {
    super();
    this.el = parent.createDiv({ cls: "gcv-composer" });
    this.input = this.el.createEl("textarea", {
      cls: "gcv-composer__input", attr: { rows: "1", "aria-label": "Message Copilot" },
    });
    const bar = this.el.createDiv({ cls: "gcv-composer__bar" });
    this.controls = bar.createDiv({ cls: "gcv-composer__controls" });
    this.button = bar.createEl("button", { cls: "gcv-send", attr: { "aria-label": "Send" } });
    this.icon = createIcon(this.button, "arrow-up");

    this.registerDomEvent(this.input, "input", () => this.updateText());
    this.registerDomEvent(this.input, "keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void this.submit();
      }
    });
    this.registerDomEvent(this.button, "click", () => {
      if (this.busy) onStop();
      else void this.submit();
    });
    this.updateText();
  }

  update(busy: boolean, disabled: boolean, placeholder: string): void {
    if (busy !== this.busy) {
      this.busy = busy;
      this.button.toggleClass("gcv-send--stop", busy);
      this.button.setAttribute("aria-label", busy ? "Stop" : "Send");
      replaceIcon(this.icon, busy ? "square" : "arrow-up");
    }
    this.input.disabled = disabled;
    this.input.placeholder = placeholder;
    this.updateButton();
  }

  setDraft(text: string): void {
    this.input.value = text;
    this.input.focus();
    this.updateText();
  }

  private updateText(): void {
    this.input.setCssProps({ "--gcv-composer-height": "auto" });
    this.input.setCssProps({ "--gcv-composer-height": `${Math.min(this.input.scrollHeight, 240)}px` });
    this.updateButton();
  }

  private updateButton(): void {
    this.button.disabled = !this.busy && (!this.input.value.trim() || this.input.disabled);
  }

  private async submit(): Promise<void> {
    const text = this.input.value;
    if (!text.trim() || this.busy || this.input.disabled || this.submitting) return;
    this.submitting = true;
    try {
      if (await this.onSend(text) && this.input.value === text) {
        this.input.value = "";
        this.updateText();
      }
    } finally {
      this.submitting = false;
    }
  }
}
