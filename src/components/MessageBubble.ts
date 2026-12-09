import { Component, Notice } from "obsidian";
import type { ChatMessage } from "../store/chatStore";
import type { PluginContextValue } from "./context";
import { ErrorCallout } from "./ErrorCallout";
import { createIcon } from "./Icon";
import { Markdown } from "./Markdown";
import { ThinkingIndicator } from "./ThinkingIndicator";
import { ToolCallBlock } from "./ToolCallBlock";

export class MessageBubble extends Component {
  readonly el: HTMLDivElement;
  private message: ChatMessage;
  private plainText?: HTMLElement;
  private reasoning?: HTMLDetailsElement;
  private reasoningBody?: HTMLDivElement;
  private tools?: HTMLDivElement;
  private readonly toolBlocks = new Map<string, ToolCallBlock>();
  private markdown?: Markdown;
  private incomplete?: HTMLSpanElement;
  private thinking?: ThinkingIndicator;
  private actions?: HTMLDivElement;
  private model?: HTMLSpanElement;
  private actionsScope?: Component;

  constructor(parent: HTMLElement, private readonly context: PluginContextValue, message: ChatMessage, switchModel?: () => void) {
    super();
    this.message = message;
    const { role, content, error, id } = message;
    const cls = `gcv-msg gcv-msg--${role}`;
    if ((role === "error" || role === "notice") && error) {
      const callout = this.addChild(new ErrorCallout(parent, context, {
        error, message: content, messageId: id, switchModel, className: cls, notice: role === "notice",
      }));
      this.el = callout.el;
      return;
    }

    this.el = parent.createDiv({ cls });
    if (role === "assistant") this.updateAssistant(message);
    else if (role === "user") this.plainText = this.el;
    else {
      createIcon(this.el, role === "error" ? "alert-triangle" : "info");
      this.plainText = this.el.createSpan();
    }
    if (this.plainText) this.plainText.textContent = content;
  }

  canUpdate(message: ChatMessage): boolean {
    return this.message.role === message.role && this.message.error === message.error
      && (message.role === "assistant" || !message.error || this.message.content === message.content);
  }

  update(message: ChatMessage): void {
    const previous = this.message;
    if (previous === message) return;
    this.message = message;
    if (message.role === "assistant") this.updateAssistant(message, previous);
    else if (this.plainText && previous.content !== message.content) this.plainText.textContent = message.content;
  }

  private updateAssistant(message: ChatMessage, previous?: ChatMessage): void {
    if (message.reasoning !== previous?.reasoning) this.updateReasoning(message.reasoning);
    if (message.toolCalls !== previous?.toolCalls) this.updateTools(message.toolCalls);
    if (message.content !== previous?.content || message.streaming !== previous?.streaming) {
      if (message.content) {
        this.markdown ??= this.addChild(new Markdown(this.el, this.context.app));
        this.markdown.update(message.content, message.streaming);
      } else if (this.markdown) {
        this.removeChild(this.markdown);
        this.markdown.el.remove();
        this.markdown = undefined;
      }
    }
    if (message.incomplete) {
      this.incomplete ??= this.el.createSpan({ cls: "gcv-msg__model", text: "Incomplete" });
    } else if (this.incomplete) {
      this.incomplete.remove();
      this.incomplete = undefined;
    }
    if (message.streaming) {
      this.thinking ??= this.addChild(new ThinkingIndicator(this.el));
      if (!previous?.streaming || previous.status !== message.status) this.thinking.update(message.status ?? "Working…");
    } else if (this.thinking) {
      this.removeChild(this.thinking);
      this.thinking.el.remove();
      this.thinking = undefined;
    }
    this.updateActions(message);
    let next = this.el.firstElementChild;
    for (const part of [this.reasoning, this.tools, this.markdown?.el, this.incomplete, this.thinking?.el, this.actions]) {
      if (!part) continue;
      if (part !== next) this.el.insertBefore(part, next);
      next = part.nextElementSibling;
    }
  }

  private updateReasoning(reasoning?: string): void {
    if (!reasoning) {
      this.reasoning?.remove();
      this.reasoning = undefined;
      this.reasoningBody = undefined;
      return;
    }
    if (!this.reasoning) {
      this.reasoning = this.el.createEl("details", { cls: "gcv-reasoning" });
      const summary = this.reasoning.createEl("summary");
      createIcon(summary, "brain");
      summary.appendText(" Reasoning");
      this.reasoningBody = this.reasoning.createDiv({ cls: "gcv-reasoning__body" });
    }
    this.reasoningBody!.textContent = reasoning;
  }

  private updateTools(calls: ChatMessage["toolCalls"]): void {
    const ids = new Set(calls.map((call) => call.id));
    for (const [id, block] of this.toolBlocks) {
      if (ids.has(id)) continue;
      this.removeChild(block);
      block.el.remove();
      this.toolBlocks.delete(id);
    }
    if (!calls.length) {
      this.tools?.remove();
      this.tools = undefined;
      return;
    }
    const tools = this.tools ??= this.el.createDiv({ cls: "gcv-tools" });
    let next = tools.firstElementChild;
    for (const call of calls) {
      let block = this.toolBlocks.get(call.id);
      if (!block) {
        block = this.addChild(new ToolCallBlock(tools, this.context));
        this.toolBlocks.set(call.id, block);
      }
      block.update(call);
      if (block.el !== next) tools.insertBefore(block.el, next);
      next = block.el.nextElementSibling;
    }
  }

  private updateActions(message: ChatMessage): void {
    if (message.streaming || !message.content) {
      if (this.actionsScope) this.removeChild(this.actionsScope);
      this.actions?.remove();
      this.actions = undefined;
      this.actionsScope = undefined;
      this.model = undefined;
      return;
    }
    if (!this.actions) {
      this.actions = this.el.createDiv({ cls: "gcv-msg__actions" });
      const scope = this.actionsScope = this.addChild(new Component());
      const copy = this.actions.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Copy" } });
      createIcon(copy, "copy");
      scope.registerDomEvent(copy, "click", () => void this.copy());
      const insert = this.actions.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Insert into note" } });
      createIcon(insert, "file-input");
      scope.registerDomEvent(insert, "click", () => {
        const editor = this.context.app.workspace.activeEditor?.editor;
        if (!editor) {
          new Notice("Open a note to insert into");
          return;
        }
        editor.replaceSelection(this.message.content);
        new Notice("Inserted into note");
      });
    }
    if (message.model) {
      if (!this.model) {
        this.model = this.actions.createSpan({ cls: "gcv-msg__model" });
        this.actions.prepend(this.model);
      }
      this.model.textContent = message.model;
    } else {
      this.model?.remove();
      this.model = undefined;
    }
  }

  private async copy(): Promise<void> {
    try {
      const ownerWindow = this.el.ownerDocument.defaultView;
      if (!ownerWindow) throw new Error("Clipboard window unavailable");
      await ownerWindow.navigator.clipboard.writeText(this.message.content);
      new Notice("Copied response");
    } catch {
      new Notice("Could not copy the response. Select the text and copy it manually.");
    }
  }
}
