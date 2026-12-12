import { humanizeTool } from "../services/permissionPolicy";
import type { ToolCall } from "../store/chatStore";
import { ErrorCallout } from "./ErrorCallout";
import type { PluginContextValue } from "./context";
import { Component } from "obsidian";
import { replaceIcon } from "./Icon";

const FRIENDLY: Record<string, string> = {
  vault_search: "Searched vault",
  vault_read_note: "Read note",
  vault_list: "Listed folder",
  vault_active_note: "Read active note",
  vault_create_note: "Created note",
  vault_edit_note: "Edited note",
  vault_append_note: "Appended to note",
  text_count: "Counted text",
  view: "Viewed file",
  grep: "Searched files",
  glob: "Found files",
  bash: "Ran command",
  edit: "Edited file",
  create: "Created file",
  web_fetch: "Fetched URL",
};

export function toolSummary(call: ToolCall): string {
  const args = (call.args ?? {}) as Record<string, unknown>;
  const target = [args.path, args.query, args.folder, args.url, args.command, args.pattern].find((v) => typeof v === "string");
  const label = call.status === "declined" ? `You declined · ${humanizeTool(call.name)}` : FRIENDLY[call.name] ?? call.name.replace(/[_-]+/g, " ");
  return target ? `${label} · ${target.length > 60 ? `${target.slice(0, 57)}…` : target}` : label;
}

export class ToolCallBlock extends Component {
  readonly el: HTMLDetailsElement;
  private readonly summary: HTMLElement;
  private readonly icon: HTMLSpanElement;
  private readonly label: HTMLSpanElement;
  private call?: ToolCall;
  private errorCallout?: ErrorCallout;

  constructor(parent: HTMLElement, private readonly context: PluginContextValue) {
    super();
    this.el = parent.createEl("details");
    this.summary = this.el.createEl("summary");
    this.icon = this.summary.createSpan({ cls: "gcv-icon", attr: { "aria-hidden": "true" } });
    this.label = this.summary.createSpan({ cls: "gcv-tool__label" });
  }

  update(call: ToolCall): void {
    if (this.call === call) return;
    this.call = call;
    if (this.errorCallout) {
      this.removeChild(this.errorCallout);
      this.errorCallout = undefined;
    }
    while (this.summary.nextElementSibling) this.summary.nextElementSibling.remove();
    this.el.className = `gcv-tool gcv-tool--${call.status}`;
    replaceIcon(this.icon, { running: "loader", failed: "x-circle", done: "check-circle-2", declined: "circle-minus" }[call.status]);
    this.icon.toggleClass("gcv-spin", call.status === "running");
    this.label.textContent = toolSummary(call);
    if (call.args && Object.keys(call.args).length) {
      this.el.createEl("pre", { cls: "gcv-tool__pre", text: JSON.stringify(call.args, null, 2) });
    }
    if (call.error) this.errorCallout = this.addChild(new ErrorCallout(this.el, this.context, { error: call.error, notice: true }));
    if (call.result) this.el.createEl("pre", { cls: "gcv-tool__pre gcv-tool__result", text: call.result });
  }
}
