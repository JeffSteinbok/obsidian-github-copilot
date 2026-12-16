import { setIcon } from "obsidian";

export function replaceIcon(icon: HTMLElement, name: string): void {
  icon.empty();
  icon.setAttribute("data-gcv-icon", name);
  setIcon(icon, name);
}

export function createIcon(parent: HTMLElement, name: string, cls = "") {
  const icon = parent.createSpan({ cls: `gcv-icon ${cls}`, attr: { "aria-hidden": "true" } });
  replaceIcon(icon, name);
  return icon;
}
