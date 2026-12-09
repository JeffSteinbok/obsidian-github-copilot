import type { Component } from "obsidian";

const mounted = new Set<() => void>();

export function mount<T extends Component>(create: (container: HTMLElement) => T, container?: HTMLElement) {
  const target = container ?? document.body.appendChild(document.createElement("div"));
  const component = create(target);
  component.load();
  const unmount = () => {
    component.unload();
    if (container) target.replaceChildren();
    else target.remove();
    mounted.delete(unmount);
  };
  mounted.add(unmount);
  return { component, unmount };
}

export function cleanup(): void {
  for (const unmount of mounted) unmount();
}
