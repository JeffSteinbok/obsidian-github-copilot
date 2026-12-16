import { Component, setTooltip } from "obsidian";
import { labelFor, shortBadge, type ModelOption } from "../services/models";
import { COPILOT_COLOR_ICON } from "../icons";
import { createIcon, replaceIcon } from "./Icon";

function modelIcon(value: string, option?: ModelOption): string {
  if (value.startsWith("fusion:")) return COPILOT_COLOR_ICON;
  if (!value || value === "auto" || option?.group === "auto") return COPILOT_COLOR_ICON;
  const model = `${value} ${option?.label ?? ""}`.toLowerCase();
  const vendor = (option?.vendor ?? "").toLowerCase();
  const providers: Array<[RegExp, string]> = [
    [/\bgemini\b/, "gemini"], [/\bclaude\b/, "claude"], [/\bgrok\b/, "xai"],
    [/\b(?:gpt|openai|o[134])\b/, "openai"], [/\bllama\b/, "meta"],
    [/\bmistral\b/, "mistral"], [/\bdeepseek\b/, "deepseek"], [/\bqwen\b/, "qwen"],
    [/\b(?:phi|microsoft)\b/, "microsoft"],
  ];
  const match = providers.find(([pattern]) => pattern.test(model)) ??
    providers.find(([pattern]) => pattern.test(vendor)) ??
    (/\banthropic\b/.test(vendor) ? [/\banthropic\b/, "claude"] : undefined) ??
    (/\bgoogle\b/.test(vendor) ? [/\bgoogle\b/, "google"] : undefined) ??
    (/\bmeta\b/.test(vendor) ? [/\bmeta\b/, "meta"] : undefined) ??
    (/\bxai\b|\bx\.ai\b/.test(vendor) ? [/\bxai\b/, "xai"] : undefined);
  return match ? `gcv-provider-${match[1]}` : "cpu";
}

function groupOptions(options: ModelOption[], filter: string) {
  const q = filter.trim().toLowerCase();
  const visible = q ? options.filter((o) => `${o.label} ${o.vendor ?? ""} ${o.value}`.toLowerCase().includes(q)) : options;
  const groups: Array<{ title: string; items: ModelOption[] }> = [];
  const fusion = visible.filter((o) => o.group === "fusion");
  if (fusion.length) groups.push({ title: "Copilot Fusion", items: fusion });
  const auto = visible.filter((o) => o.group === "auto");
  if (auto.length) groups.push({ title: "Automatic", items: auto });
  const byVendor = new Map<string, ModelOption[]>();
  for (const o of visible.filter((o) => o.group === "model")) {
    const key = o.vendor ?? "Models";
    byVendor.set(key, [...(byVendor.get(key) ?? []), o]);
  }
  for (const [title, items] of byVendor) groups.push({ title, items });
  return groups;
}

export class ModelPicker extends Component {
  private readonly el: HTMLDivElement;
  private readonly trigger: HTMLButtonElement;
  private readonly icon: HTMLSpanElement;
  private readonly label: HTMLSpanElement;
  private options: ModelOption[] = [];
  private value = "";
  private iconName = COPILOT_COLOR_ICON;
  private filter = "";
  private popup?: { scope: Component; list: HTMLDivElement };

  constructor(parent: HTMLElement, private readonly onChange: (value: string) => void) {
    super();
    this.el = parent.createDiv({ cls: "gcv-picker" });
    this.trigger = this.el.createEl("button", {
      cls: "gcv-chip",
      attr: { "aria-haspopup": "listbox", "aria-expanded": "false" },
    });
    this.icon = createIcon(this.trigger, COPILOT_COLOR_ICON);
    this.label = this.trigger.createSpan({ cls: "gcv-chip__text" });
    createIcon(this.trigger, "chevron-down", "gcv-chip__chev");
    this.registerDomEvent(this.trigger, "click", () => {
      if (this.popup) this.close();
      else this.open();
    });
    this.register(this.el.onWindowMigrated(() => {
      if (!this.popup) return;
      this.close();
      this.open();
    }));
  }

  update(options: ModelOption[], value: string, disabled: boolean, emptyLabel = "Models unavailable"): void {
    const changed = this.options !== options || this.value !== value;
    const isFusion = value.startsWith("fusion:");
    if (isFusion !== this.value.startsWith("fusion:")) {
      this.trigger.toggleClass("gcv-chip--fusion", isFusion);
    }
    const selected = options.find((option) => option.value === value);
    const icon = modelIcon(value, selected);
    if (icon !== this.iconName) {
      replaceIcon(this.icon, icon);
      this.iconName = icon;
    }
    this.options = options;
    this.value = value;
    this.trigger.disabled = disabled || options.length === 0;
    this.label.textContent = options.length ? labelFor(value, options) : disabled ? "Loading models…" : emptyLabel;
    const tooltip = [this.label.textContent, selected?.description].filter(Boolean).join(" — ");
    setTooltip(this.trigger, tooltip, { placement: "top" });
    this.trigger.setAttribute("aria-label", tooltip);
    if (changed && this.popup) this.renderOptions(this.popup.list);
  }

  activate(): void {
    this.trigger.focus();
    this.trigger.click();
  }

  private open(): void {
    const doc = this.el.ownerDocument;
    const ownerWindow = doc.defaultView;
    if (!ownerWindow) return;

    const scope = this.addChild(new Component());
    const el = doc.body.createDiv({ cls: "gcv-popover", attr: { role: "listbox" } });
    scope.register(() => el.remove());
    const search = el.createEl("input", {
      cls: "gcv-popover__search", attr: { placeholder: "Search models" },
      value: this.filter,
    });
    const list = el.createDiv({ cls: "gcv-popover__list" });
    this.popup = { scope, list };
    this.trigger.setAttribute("aria-expanded", "true");
    this.renderOptions(list);

    const updatePosition = () => this.position(el, ownerWindow);
    scope.registerDomEvent(ownerWindow, "resize", updatePosition);
    scope.registerDomEvent(ownerWindow, "scroll", updatePosition, true);
    scope.registerDomEvent(doc, "mousedown", (event) => {
      const target = event.target as Node;
      if (!this.el.contains(target) && !el.contains(target)) this.close();
    });
    scope.registerDomEvent(el, "keydown", (event) => {
      if (event.key === "Escape") this.close();
    });
    scope.registerDomEvent(search, "input", () => {
      this.filter = search.value;
      this.renderOptions(list);
    });
    scope.registerDomEvent(list, "click", (event) => {
      const option = (event.target as Element).closest<HTMLButtonElement>("button[data-model]");
      const value = option?.dataset.model;
      if (value === undefined) return;
      this.onChange(value);
      this.close();
      this.filter = "";
    });
    updatePosition();
    search.focus();
  }

  private close(): void {
    if (!this.popup) return;
    this.removeChild(this.popup.scope);
    this.popup = undefined;
    this.trigger.setAttribute("aria-expanded", "false");
  }

  private position(el: HTMLDivElement, ownerWindow: Window): void {
    const rect = this.trigger.getBoundingClientRect();
    const margin = 12;
    const spaceAbove = Math.max(0, rect.top - margin);
    const spaceBelow = Math.max(0, ownerWindow.innerHeight - rect.bottom - margin);
    const openAbove = spaceAbove >= 240 || spaceAbove >= spaceBelow;
    const maxHeight = Math.max(120, Math.min(420, openAbove ? spaceAbove : spaceBelow));
    const width = Math.min(380, ownerWindow.innerWidth - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, ownerWindow.innerWidth - width - margin));
    el.setCssProps({
      "--gcv-popover-left": `${left}px`,
      "--gcv-popover-width": `${width}px`,
      "--gcv-popover-max-height": `${maxHeight}px`,
      "--gcv-popover-top": openAbove ? "auto" : `${rect.bottom + 6}px`,
      "--gcv-popover-bottom": openAbove ? `${ownerWindow.innerHeight - rect.top + 6}px` : "auto",
    });
  }

  private renderOptions(list: HTMLDivElement): void {
    list.empty();
    if (!this.filter) {
      const button = this.createOption(list, "");
      const label = button.createSpan({ cls: "gcv-option__label" });
      createIcon(label, "check", "gcv-option__check");
      label.createSpan({ cls: "gcv-option__name", text: "Default" });
      button.createSpan({ cls: "gcv-option__desc", text: "Use Copilot's default model" });
      setTooltip(button, "Default — Use Copilot's default model", { placement: "top" });
    }
    const groups = groupOptions(this.options, this.filter);
    for (const { title, items } of groups) {
      const group = list.createDiv({ cls: title === "Copilot Fusion" ? "gcv-group gcv-group--fusion" : "gcv-group" });
      group.createDiv({ cls: "gcv-group__title", text: title });
      for (const option of items) {
        const button = this.createOption(group, option.value);
        const label = button.createSpan({ cls: "gcv-option__label" });
        createIcon(label, "check", "gcv-option__check");
        createIcon(label, modelIcon(option.value, option));
        label.createSpan({ cls: "gcv-option__name", text: option.label });
        if (option.badge) label.createSpan({ cls: "gcv-option__badge", text: shortBadge(option.badge), title: option.badge });
        if (option.description) button.createSpan({ cls: "gcv-option__desc", text: option.description });
        setTooltip(button, [option.label, option.description].filter(Boolean).join(" — "), { placement: "top" });
      }
    }
    if (!groups.length) list.createDiv({ cls: "gcv-empty-hint", text: `No models match “${this.filter}”.` });
  }

  private createOption(parent: HTMLElement, value: string): HTMLButtonElement {
    const selected = this.value === value;
    return parent.createEl("button", {
      cls: selected ? "gcv-option is-selected" : "gcv-option",
      attr: { role: "option", "aria-selected": String(selected), "data-model": value },
    });
  }
}
