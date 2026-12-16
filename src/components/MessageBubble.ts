import { Component, Notice } from "obsidian";
import type { ChatMessage } from "../store/chatStore";
import type { PluginContextValue } from "./context";
import { ErrorCallout } from "./ErrorCallout";
import { createIcon } from "./Icon";
import { Markdown } from "./Markdown";
import { ThinkingIndicator } from "./ThinkingIndicator";
import { ToolCallBlock } from "./ToolCallBlock";

function orderRows(parent: HTMLElement, rows: (HTMLElement | undefined)[], next = parent.firstElementChild): void {
  for (const row of rows) {
    if (!row) continue;
    if (row !== next) parent.insertBefore(row, next);
    next = row.nextElementSibling;
  }
}

function activityLabel(searches: number, reads: number): string {
  return [
    searches && `${searches} vault ${searches === 1 ? "search" : "searches"}`,
    reads && `${reads} ${reads === 1 ? "note" : "notes"} read`,
  ].filter(Boolean).join(" · ");
}

function vaultActivity(
  tools: HTMLElement, run: HTMLDetailsElement[], searches: number, unused: Set<HTMLDetailsElement>,
  focused: HTMLElement | null,
): HTMLDetailsElement {
  // Reuse a disclosure even when earlier calls finish late or two runs join.
  const groups = run.map((row) => row.closest<HTMLDetailsElement>(".gcv-vault-activity"))
    .filter((group): group is HTMLDetailsElement => !!group && unused.has(group));
  const openGroup = groups.find((item) => item.open);
  let group = groups.find((item) => item.firstElementChild === focused) ?? openGroup ?? groups[0];
  if (!group) {
    group = tools.createEl("details", { cls: "gcv-vault-activity" });
    group.createEl("summary");
    group.open = run.some((row) => row.open);
  }
  group.open ||= !!openGroup || run.some((row) => row.contains(focused));
  unused.delete(group);
  const summary = group.firstElementChild!;
  const label = activityLabel(searches, run.length - searches);
  if (summary.textContent !== label) summary.textContent = label;
  orderRows(group, run, summary.nextElementSibling);
  return group;
}

export class MessageBubble extends Component {
  readonly el: HTMLDivElement;
  private message: ChatMessage;
  private plainText?: HTMLElement;
  private delivery?: HTMLSpanElement;
  private activity?: HTMLDetailsElement;
  private activityLabel?: HTMLElement;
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
    else if (role === "user") {
      this.delivery = this.el.createSpan({ cls: "gcv-msg__delivery" });
      this.plainText = this.el.createSpan();
      this.updateDelivery(message);
    }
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
    else {
      if (this.plainText && previous.content !== message.content) this.plainText.textContent = message.content;
      if (message.role === "user" && previous.delivery !== message.delivery) this.updateDelivery(message);
    }
  }

  private updateDelivery(message: ChatMessage): void {
    if (!this.delivery) return;
    this.delivery.textContent = message.delivery ? {
      steering: "Steering",
      queued: "Queued follow-up",
      sent: "Follow-up sent",
      "not-sent": "Not sent",
    }[message.delivery] : "";
    this.delivery.hidden = !message.delivery;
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
    this.updateActivity(message, previous);
    this.updateActions(message);
    orderRows(this.el, [this.activity, this.markdown?.el, this.incomplete, this.thinking?.el, this.actions]);
  }

  private updateActivity(message: ChatMessage, previous?: ChatMessage): void {
    const count = (message.reasoning ? 1 : 0) + message.toolCalls.length;
    if (!count) {
      this.activity?.remove();
      this.activity = undefined;
      this.activityLabel = undefined;
      return;
    }
    if (!this.activity) {
      this.activity = this.el.createEl("details", { cls: "gcv-activity" });
      this.activity.open = !!message.streaming;
      const summary = this.activity.createEl("summary");
      createIcon(summary, "chevron-right", "gcv-activity__chevron");
      this.activityLabel = summary.createSpan();
    }
    this.activityLabel!.textContent = `${count} ${count === 1 ? "step" : "steps"}`;
    orderRows(this.activity, [this.reasoning, this.tools], this.activity.firstElementChild?.nextElementSibling);
    if (!previous?.streaming && message.streaming) this.activity.open = true;
    if (previous?.streaming && !message.streaming) {
      if (this.activity.contains(this.activity.ownerDocument.activeElement)) {
        this.activity.querySelector<HTMLElement>("summary")?.focus({ preventScroll: true });
      }
      this.activity.open = false;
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
    const focused = tools.querySelector<HTMLElement>(":focus");
    const unused = new Set(tools.querySelectorAll<HTMLDetailsElement>(".gcv-vault-activity"));
    const rows: HTMLDetailsElement[] = [];
    let run: HTMLDetailsElement[] = [];
    let searches = 0;
    const flushRun = () => {
      if (run.length < 2) {
        rows.push(...run);
      } else {
        rows.push(vaultActivity(tools, run, searches, unused, focused));
      }
      run = [];
      searches = 0;
    };
    for (const call of calls) {
      let block = this.toolBlocks.get(call.id);
      if (!block) {
        block = this.addChild(new ToolCallBlock(tools, this.context));
        this.toolBlocks.set(call.id, block);
      }
      block.update(call);
      if (call.status === "done" && !call.error && (call.name === "vault_search" || call.name === "vault_read_note")) {
        run.push(block.el);
        if (call.name === "vault_search") searches++;
      } else {
        flushRun();
        rows.push(block.el);
      }
    }
    flushRun();
    for (const group of unused) group.remove();
    orderRows(tools, rows);
    // Moving a focused row with insertBefore can return focus to the document body.
    if (focused?.isConnected && focused !== tools.ownerDocument.activeElement) focused.focus({ preventScroll: true });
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
