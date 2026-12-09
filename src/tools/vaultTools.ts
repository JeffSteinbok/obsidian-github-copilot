import { FileSystemAdapter, normalizePath, TExternalFile, TFile, TFolder, type App } from "obsidian";
import { lstat } from "node:fs/promises";
import type { ToolDefinition } from "../services/sdkProtocol";

function defineTool(name: string, { handler, ...definition }: Omit<ToolDefinition, "name"> & {
  handler: (args: Record<string, unknown>) => Promise<string>;
}) {
  return { name, ...definition, handler: async (args: unknown) => {
    if (typeof args !== "object" || !args || Array.isArray(args)) throw new Error("Tool arguments must be an object.");
    return handler(args as Record<string, unknown>);
  } };
}

function textArg(value: unknown, name: string): string {
  if (typeof value !== "string") throw new Error(`Provide a string for ${name}.`);
  return value;
}

export const WRITE_TOOL_NAMES = ["vault_create_note", "vault_edit_note", "vault_append_note"] as const;

const MAX_READ_CHARS = 60_000;
const SEARCH_YIELD_INTERVAL = 100;

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

/** Normalize a vault-relative path and reject anything that could escape the vault. */
export function safeVaultPath(input: unknown, configDir: string): string {
  if (typeof input !== "string" || !input.trim()) throw new Error("A vault-relative path is required.");
  const raw = input.trim().replace(/\\/g, "/");
  if (raw.startsWith("/") || raw.includes(":") || raw.includes("\0")) throw new Error("Use a path relative to the vault root.");
  const config = configDir.toLowerCase().normalize("NFC");
  for (const part of raw.split("/").filter(Boolean)) {
    if (part.startsWith(".") || part.endsWith(".") || part.endsWith(" ") || part.toLowerCase().normalize("NFC") === config ||
      (process.platform === "win32" && /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(part))) {
      throw new Error("Hidden, protected or ambiguous vault paths are off limits.");
    }
  }
  return normalizePath(raw);
}

function notePath(app: App, value: unknown, addExtension = false): string {
  const relative = safeVaultPath(value, app.vault.configDir);
  if (addExtension && !relative.split("/").at(-1)?.includes(".")) return `${relative}.md`;
  if (!/\.md$/i.test(relative)) throw new Error("Only Markdown notes are supported.");
  return relative;
}

// Vault APIs handle all content; stat only the native paths to reject linked directories and files.
async function isUnlinked(app: App, relative: string, folders?: Map<string, Promise<boolean>>): Promise<boolean> {
  if (relative === "/") return true;
  const adapter = app.vault.adapter;
  if (!(adapter instanceof FileSystemAdapter)) throw new Error("Vault tools require a local desktop vault.");
  const parent = relative.slice(0, Math.max(0, relative.lastIndexOf("/")));
  if (parent) {
    let check = folders?.get(parent);
    if (!check) {
      check = isUnlinked(app, parent, folders);
      folders?.set(parent, check);
    }
    if (!await check) return false;
  }
  try {
    const stat = await lstat(adapter.getFullPath(relative));
    return !stat.isSymbolicLink() && (stat.isDirectory() || (stat.isFile() && stat.nlink === 1));
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") return true;
    throw error;
  }
}

async function assertUnlinked(app: App, path: string): Promise<void> {
  if (!await isUnlinked(app, path)) throw new Error("Linked or special files and folders are off limits.");
}

async function getNote(app: App, path: string): Promise<TFile> {
  await assertUnlinked(app, path);
  const file = app.vault.getFileByPath(path);
  if (!file || file instanceof TExternalFile) throw new Error(`No vault note at "${path}".`);
  return file;
}

async function ensureFolder(app: App, filePath: string): Promise<void> {
  const folder = filePath.split("/").slice(0, -1).join("/");
  if (!folder || app.vault.getAbstractFileByPath(folder)) return;
  await app.vault.createFolder(folder);
}

function truncate(text: string): string {
  return text.length > MAX_READ_CHARS ? `${text.slice(0, MAX_READ_CHARS)}\n\n…[truncated ${text.length - MAX_READ_CHARS} characters]` : text;
}

export async function searchVault(app: App, query: string, limit = 20, canInclude?: (path: string) => Promise<boolean>): Promise<Array<{ path: string; score: number; snippet?: string }>> {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const results: Array<{ path: string; score: number; snippet?: string }> = [];
  const files = app.vault.getMarkdownFiles();
  for (let index = 0; index < files.length; index++) {
    if (index > 0 && index % SEARCH_YIELD_INTERVAL === 0) await yieldToEventLoop();
    const file = files[index];
    if (!isVisibleNote(app, file)) continue;
    const cache = app.metadataCache.getFileCache(file);
    const haystacks = {
      path: file.path.toLowerCase(),
      headings: (cache?.headings ?? []).map((h) => h.heading.toLowerCase()).join(" \u0000 "),
      tags: (cache?.tags ?? []).map((t) => t.tag.toLowerCase()).join(" "),
      aliases: readAliases(cache?.frontmatter?.aliases),
    };
    let score = 0;
    for (const term of terms) {
      if (haystacks.path.includes(term)) score += 3;
      if (haystacks.headings.includes(term)) score += 2;
      if (haystacks.tags.includes(term)) score += 2;
      if (haystacks.aliases.includes(term)) score += 2;
    }
    if (score > 0) {
      const match = { path: file.path, score };
      const position = results.findIndex((result) =>
        result.score < score || (result.score === score && result.path.localeCompare(file.path) > 0));
      if (position === -1 && results.length >= limit) continue;
      if (canInclude && !await canInclude(file.path)) continue;
      if (position === -1) {
        results.push(match);
      } else {
        results.splice(position, 0, match);
        if (results.length > limit) results.pop();
      }
    }
  }
  return results;
}

function readAliases(value: unknown): string {
  if (typeof value === "string") return value.toLowerCase();
  if (!Array.isArray(value)) return "";
  return value.filter((item) => typeof item === "string").join(" ").toLowerCase();
}

function isVisibleNote(app: App, file: TFile): boolean {
  if (file instanceof TExternalFile) return false;
  try {
    notePath(app, file.path);
    return true;
  } catch {
    return false;
  }
}

/** Full-text pass over note bodies for queries the metadata index can't answer. */
async function contentSearch(app: App, query: string, limit: number, exclude: Set<string>, canRead: (path: string) => Promise<boolean>) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits: Array<{ path: string; score: number; snippet: string }> = [];
  const files = app.vault.getMarkdownFiles();
  for (let index = 0; index < files.length; index++) {
    if (index > 0 && index % SEARCH_YIELD_INTERVAL === 0) await yieldToEventLoop();
    if (hits.length >= limit) break;
    const file = files[index];
    if (exclude.has(file.path) || !isVisibleNote(app, file) || !await canRead(file.path)) continue;
    const text = await app.vault.cachedRead(file);
    const lowerText = text.toLowerCase();
    const idx = terms.length ? lowerText.indexOf(terms[0]) : -1;
    if (idx >= 0 && terms.every((term) => lowerText.includes(term))) {
      const snippet = text.slice(Math.max(0, idx - 80), idx + terms[0].length + 80).replace(/\s+/g, " ").trim();
      hits.push({ path: file.path, score: 1, snippet });
    }
  }
  return hits;
}

export function createVaultTools(app: App) {
  const search = defineTool("vault_search", {
    title: "Search vault",
    description:
      "Search the user's Obsidian vault. Matches note paths, headings, tags and aliases, then note text. Returns vault-relative paths with snippets.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words or phrase to search for" },
        limit: {         type: "number", description: "Maximum results (default 20)" },
      },
      required: ["query"],
    },
    skipPermission: true,
    handler: async (args) => {
      const query = textArg(args.query, "query").trim();
      if (!query || query.length > 512) throw new Error("Provide a search query between 1 and 512 characters.");
      if (args.limit !== undefined && !Number.isInteger(args.limit)) throw new Error("Limit must be an integer.");
      const limit = typeof args.limit === "number" ? Math.min(Math.max(args.limit, 1), 100) : 20;
      const folders = new Map<string, Promise<boolean>>();
      const canRead = (path: string) => isUnlinked(app, path, folders);
      const meta = await searchVault(app, query, limit, canRead);
      const body = meta.length < limit ? await contentSearch(app, query, limit - meta.length, new Set(meta.map((m) => m.path)), canRead) : [];
      const all = [...meta, ...body];
      return all.length ? JSON.stringify(all, null, 2) : `No notes match "${query}".`;
    },
  });

  const read = defineTool("vault_read_note", {
    title: "Read note",
    description: "Read a note from the vault by its vault-relative path (e.g. 'Projects/Plan.md').",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Vault-relative path to the note" } },
      required: ["path"],
    },
    skipPermission: true,
    handler: async (args) => truncate(await app.vault.cachedRead(await getNote(app, notePath(app, args.path)))),
  });

  const list = defineTool("vault_list", {
    title: "List folder",
    description: "List notes and subfolders in a vault folder. Omit folder for the vault root.",
    parameters: {
      type: "object",
      properties: { folder: { type: "string", description: "Vault-relative folder path" } },
    },
    skipPermission: true,
    handler: async (args) => {
      const path = args.folder === undefined ? "/" : safeVaultPath(args.folder, app.vault.configDir);
      await assertUnlinked(app, path);
      const folder = path === "/" ? app.vault.getRoot() : app.vault.getAbstractFileByPath(path);
      if (!(folder instanceof TFolder)) throw new Error(`No folder at "${path}".`);
      const entries: string[] = [];
      const config = app.vault.configDir.toLowerCase().normalize("NFC");
      for (const child of folder.children) {
        if (child instanceof TFolder && !child.name.startsWith(".") && child.name.toLowerCase().normalize("NFC") !== config) {
          if (await isUnlinked(app, child.path)) entries.push(`${child.path}/`);
        } else if (child instanceof TFile && isVisibleNote(app, child) && await isUnlinked(app, child.path)) {
          entries.push(child.path);
        }
      }
      entries.sort();
      return entries.length ? entries.join("\n") : "(empty folder)";
    },
  });

  const active = defineTool("vault_active_note", {
    title: "Active note",
    description: "Get the path and content of the note the user currently has open.",
    parameters: { type: "object", properties: {} },
    skipPermission: true,
    handler: async () => {
      const file = app.workspace.getActiveFile();
      if (!file || !isVisibleNote(app, file)) return "No vault note is open.";
      await assertUnlinked(app, file.path);
      return `Path: ${file.path}\n\n${truncate(await app.vault.cachedRead(file))}`;
    },
  });

  const create = defineTool("vault_create_note", {
    title: "Create note",
    description: "Create a new note in the vault. Fails if the note already exists.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Vault-relative path, ending in .md" },
        content: { type: "string", description: "Markdown content" },
      },
      required: ["path", "content"],
    },
    handler: async (args) => {
      const path = notePath(app, args.path, true);
      const content = textArg(args.content, "content");
      await assertUnlinked(app, path);
      if (app.vault.getAbstractFileByPath(path)) throw new Error(`"${path}" already exists. Use vault_edit_note instead.`);
      await ensureFolder(app, path);
      await app.vault.create(path, content);
      return `Created ${path}`;
    },
  });

  const edit = defineTool("vault_edit_note", {
    title: "Edit note",
    description:
      "Edit an existing note. Provide `find` and `replace` to change one exact passage. Use only `content` for whole-note replacements, which require approval.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Vault-relative path to the note" },
        find: { type: "string", description: "Exact text to replace (must occur exactly once)" },
        replace: { type: "string", description: "Replacement text" },
        content: { type: "string", description: "New full content (when not using find/replace)" },
      },
      required: ["path"],
    },
    handler: async (args) => {
      const file = await getNote(app, notePath(app, args.path));
      if (args.find !== undefined) {
        const find = textArg(args.find, "find");
        const replace = textArg(args.replace, "replace");
        if (!find || args.content !== undefined) throw new Error("Provide either a non-empty find and replace, or full content.");
        let previous = "";
        await app.vault.process(file, (text) => {
          if (find === text) throw new Error("Use `content` to replace the entire note. Full replacements require approval.");
          previous = text;
          const position = text.indexOf(find);
          if (position < 0) throw new Error("`find` text not found.");
          if (text.indexOf(find, position + 1) >= 0) throw new Error("`find` text occurs more than once; make it unique.");
          return text.slice(0, position) + replace + text.slice(position + find.length);
        });
        return `Edited ${file.path}\n\nPrevious content:\n${truncate(previous)}`;
      }
      if (typeof args.content !== "string") throw new Error("Provide find/replace or content.");
      await app.vault.modify(file, args.content);
      return `Replaced content of ${file.path}`;
    },
  });

  const append = defineTool("vault_append_note", {
    title: "Append to note",
    description: "Append markdown to the end of an existing note, creating the note if it does not exist.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Vault-relative path" },
        content: { type: "string", description: "Markdown to append" },
      },
      required: ["path", "content"],
    },
    handler: async (args) => {
      const path = notePath(app, args.path, true);
      const content = textArg(args.content, "content");
      await assertUnlinked(app, path);
      const existing = app.vault.getAbstractFileByPath(path);
      if (existing instanceof TExternalFile) throw new Error("Only vault notes can be edited.");
      if (existing instanceof TFile) {
        await app.vault.process(existing, (text) =>
          (text.endsWith("\n") || !text ? text : `${text}\n`) + content);
        return `Appended to ${path}`;
      }
      await ensureFolder(app, path);
      await app.vault.create(path, content);
      return `Created ${path}`;
    },
  });

  return [search, read, list, active, create, edit, append];
}
