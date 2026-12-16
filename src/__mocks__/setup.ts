import "@testing-library/jest-dom/vitest";

export function installObsidianDom(ownerWindow: Window & typeof globalThis): void {
  const prototype = ownerWindow.HTMLElement.prototype;
  prototype.createEl = function (tag, info, callback) {
    const el = this.ownerDocument.createElement(tag);
    const options = typeof info === "string" ? { cls: info } : info;
    if (options?.cls) el.className = Array.isArray(options.cls) ? options.cls.join(" ") : options.cls;
    if (options?.text !== undefined) el.append(options.text);
    if (options?.title) el.title = options.title;
    if (options?.value !== undefined && el instanceof ownerWindow.HTMLInputElement) el.value = options.value;
    if (options?.type !== undefined && el instanceof ownerWindow.HTMLButtonElement) el.setAttribute("type", options.type);
    if (options?.href !== undefined && el instanceof ownerWindow.HTMLAnchorElement) el.href = options.href;
    for (const [name, value] of Object.entries(options?.attr ?? {})) {
      if (value !== null) el.setAttribute(name, String(value));
    }
    this.append(el);
    callback?.(el);
    return el;
  };
  prototype.createDiv = function (info, callback) { return this.createEl("div", info, callback); };
  prototype.createSpan = function (info, callback) { return this.createEl("span", info, callback); };
  prototype.setAttrs = function (attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      if (value === null) this.removeAttribute(name);
      else this.setAttribute(name, String(value));
    }
  };
  prototype.empty = function () { this.replaceChildren(); };
  prototype.appendText = function (value) { this.append(value); };
  prototype.addClass = function (...classes) { this.classList.add(...classes); };
  prototype.toggleClass = function (classes, value) {
    for (const name of typeof classes === "string" ? [classes] : classes) this.classList.toggle(name, value);
  };
  prototype.onWindowMigrated = function () { return () => {}; };
  prototype.setCssProps = function (styles) {
    for (const [name, value] of Object.entries(styles)) this.style.setProperty(name, value);
  };
}

if (typeof window !== "undefined") installObsidianDom(window);
