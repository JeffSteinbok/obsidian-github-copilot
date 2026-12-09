import { setIcon } from "obsidian";

export function createIcon(parent: HTMLElement, name: string, cls = "") {
  const icon = parent.createSpan({ cls: `gcv-icon ${cls}`, attr: { "aria-hidden": "true" } });
  setIcon(icon, name);
  return icon;
}
