import { vi } from "vitest";
import { join } from "node:path";

export class TAbstractFile {
  constructor(public path: string) {}
  get name(): string {
    return this.path.split("/").pop() ?? this.path;
  }
}
export class TFile extends TAbstractFile {
  get basename(): string {
    return this.name.replace(/\.[^.]+$/, "");
  }
  get extension(): string {
    return this.name.split(".").pop() ?? "";
  }
}
export class TFolder extends TAbstractFile {
  children: TAbstractFile[] = [];
}
export class TExternalFile extends TFile {}
export class FileSystemAdapter {
  constructor(private base = "/vault") {}
  getBasePath(): string {
    return this.base;
  }
  getFullPath(path: string): string {
    return join(this.base, path);
  }
}

export const normalizePath = (p: string): string => p.replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
export const apiVersion = "1.14.4";
export const setIcon = vi.fn((el: HTMLElement, name: string) => {
  const svg = el.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("data-icon", name);
  el.append(svg);
});
export const addIcon = vi.fn();
export const setTooltip = vi.fn();
export const MarkdownRenderer = { render: vi.fn(async (_app: unknown, md: string, el: HTMLElement) => void (el.textContent = md)) };
export class Notice {
  constructor(public message?: string) {}
}
export class Menu {
  static last?: Menu;
  readonly items: { title: string; onClick?: () => void }[] = [];
  addItem(cb: (item: { setTitle(t: string): unknown; setIcon(i: string): unknown; onClick(fn: () => void): unknown }) => void) {
    const entry: { title: string; onClick?: () => void } = { title: "" };
    const item = {
      setTitle: (t: string) => { entry.title = t; return item; },
      setIcon: () => item,
      onClick: (fn: () => void) => { entry.onClick = fn; return item; },
    };
    cb(item);
    this.items.push(entry);
    return this;
  }
  showAtMouseEvent() { Menu.last = this; }
}
export class Component {
  private loaded = false;
  private readonly children = new Set<Component>();
  private readonly cleanups: (() => void)[] = [];

  load() {
    if (this.loaded) return;
    this.loaded = true;
    this.onload();
    for (const child of this.children) child.load();
  }
  unload() {
    if (!this.loaded) return;
    this.loaded = false;
    this.onunload();
    for (const child of this.children) child.unload();
    for (const cleanup of this.cleanups.splice(0).reverse()) cleanup();
  }
  onload() {}
  onunload() {}
  addChild<T extends Component>(child: T): T {
    this.children.add(child);
    if (this.loaded) child.load();
    return child;
  }
  removeChild(child: Component) {
    this.children.delete(child);
    child.unload();
  }
  register(cleanup: () => void) {
    this.cleanups.push(cleanup);
  }
  registerDomEvent(target: EventTarget, name: string, callback: EventListener, options?: boolean | AddEventListenerOptions) {
    target.addEventListener(name, callback, options);
    this.register(() => target.removeEventListener(name, callback, options));
  }
  registerEvent(ref: { off: () => void }) {
    this.register(ref.off);
  }
}
export class ItemView extends Component {
  containerEl = document.createElement("div");
  contentEl = document.createElement("div");
  constructor(public leaf: unknown) {
    super();
    this.containerEl.append(this.contentEl);
  }
}
export class MarkdownView {
  file?: TFile;
  editor!: import("obsidian").Editor;
  getMode(): "source" | "preview" { return "source"; }
}
export class Plugin extends Component {}
export class PluginSettingTab {
  containerEl = document.createElement("div");
  hide() {}
}
export class Setting {}

export class App {
  vault = {
    adapter: new FileSystemAdapter(),
    configDir: ".obsidian",
    getFileByPath: vi.fn(),
    getAbstractFileByPath: vi.fn(),
    getMarkdownFiles: vi.fn<() => TFile[]>(() => []),
    getRoot: vi.fn(() => new TFolder("")),
    cachedRead: vi.fn(async (_file: TFile) => ""),
    create: vi.fn(),
    modify: vi.fn(),
    process: vi.fn(),
    createFolder: vi.fn(),
  };
  workspace = {
    getActiveFile: vi.fn<() => TFile | null>(() => null),
    getLeavesOfType: vi.fn<(_type: string) => Array<{ view: unknown }>>(() => []),
    openLinkText: vi.fn(),
    on: vi.fn((_name: string, _callback: (file: TFile | null) => void) => {
      const ref = { off: () => this.workspace.offref(ref) };
      return ref;
    }),
    offref: vi.fn(),
  };
  metadataCache = { getFileCache: vi.fn<(_file: TFile) => import("obsidian").CachedMetadata | null>(() => null) };
}
