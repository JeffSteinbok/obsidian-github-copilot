import { Component } from "obsidian";
import type { PermissionPrompt as Prompt } from "../store/chatStore";
import { createIcon } from "./Icon";

export class PermissionPrompt extends Component {
  readonly el: HTMLDivElement;

  constructor(parent: HTMLElement, prompt: Prompt, onDecide: (decision: "once" | "session" | "deny") => void) {
    super();
    this.el = parent.createDiv({ cls: "gcv-permission", attr: { role: "alertdialog", "aria-label": "Permission request" } });
    const head = this.el.createDiv({ cls: "gcv-permission__head" });
    createIcon(head, "shield-alert");
    head.createSpan({ text: `Copilot wants to: ${prompt.title}` });
    if (prompt.detail) this.el.createEl("pre", { cls: "gcv-permission__detail", text: prompt.detail });
    const actions = this.el.createDiv({ cls: "gcv-permission__actions" });
    const allow = actions.createEl("button", { cls: "mod-cta", text: "Allow" });
    this.registerDomEvent(allow, "click", () => onDecide("once"));
    if (prompt.sessionKey) {
      const session = actions.createEl("button", { text: "Allow for this chat" });
      this.registerDomEvent(session, "click", () => onDecide("session"));
    }
    const deny = actions.createEl("button", { cls: "mod-warning", text: "Deny" });
    this.registerDomEvent(deny, "click", () => onDecide("deny"));
  }
}
