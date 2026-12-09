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
export const setIcon = vi.fn();
export const addIcon = vi.fn();
export const setTooltip = vi.fn();
export const MarkdownRenderer = { render: vi.fn(async (_app: unknown, md: string, el: HTMLElement) => void (el.textContent = md)) };
export class Notice {
  constructor(public message?: string) {}
}
export class Component {
  load() {}
  unload() {}
}
export class ItemView extends Component {
  containerEl = document.createElement("div");
  constructor(public leaf: unknown) {
    super();
  }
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
  workspace = { getActiveFile: vi.fn<() => TFile | null>(() => null), openLinkText: vi.fn(), on: vi.fn(() => ({})), offref: vi.fn() };
  metadataCache = { getFileCache: vi.fn<(_file: TFile) => import("obsidian").CachedMetadata | null>(() => null) };
}
