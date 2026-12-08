import { defineTool } from "@microsoft/copilot-sdk";
import { normalizePath, TFile, TFolder, type App } from "obsidian";

export const READ_TOOL_NAMES = ["vault_search", "vault_read_note", "vault_list", "vault_active_note"] as const;
export const WRITE_TOOL_NAMES = ["vault_create_note", "vault_edit_note", "vault_append_note"] as const;

const MAX_READ_CHARS = 60_000;

/** Normalize a vault-relative path and reject anything that could escape the vault. */
export function safeVaultPath(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) throw new Error("A vault-relative path is required.");
  const raw = input.trim().replace(/\\/g, "/");
  if (raw.startsWith("/") || /^[a-zA-Z]:/.test(raw)) throw new Error("Use a path relative to the vault root.");
  const normalized = normalizePath(raw);
  if (normalized.split("/").some((part) => part === ".." || part === ".")) throw new Error("Path must stay inside the vault.");
  if (normalized.split("/")[0] === ".obsidian") throw new Error("The .obsidian folder is off limits.");
  return normalized;
}

function getFile(app: App, path: string): TFile {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error(`No note at "${path}".`);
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

export function searchVault(app: App, query: string, limit = 20): Array<{ path: string; score: number; snippet?: string }> {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const results: Array<{ path: string; score: number; snippet?: string }> = [];
  for (const file of app.vault.getMarkdownFiles()) {
    const cache = app.metadataCache.getFileCache(file);
    const haystacks = {
      path: file.path.toLowerCase(),
      headings: (cache?.headings ?? []).map((h) => h.heading.toLowerCase()).join(" \u0000 "),
      tags: (cache?.tags ?? []).map((t) => t.tag.toLowerCase()).join(" "),
      aliases: ([] as string[]).concat(cache?.frontmatter?.aliases ?? []).join(" ").toLowerCase(),
    };
    let score = 0;
    for (const term of terms) {
      if (haystacks.path.includes(term)) score += 3;
      if (haystacks.headings.includes(term)) score += 2;
      if (haystacks.tags.includes(term)) score += 2;
      if (haystacks.aliases.includes(term)) score += 2;
    }
    if (score > 0) results.push({ path: file.path, score });
  }
  results.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  return results.slice(0, limit);
}

/** Full-text pass over note bodies for queries the metadata index can't answer. */
async function contentSearch(app: App, query: string, limit: number, exclude: Set<string>) {
  const needle = query.toLowerCase();
  const hits: Array<{ path: string; score: number; snippet: string }> = [];
  for (const file of app.vault.getMarkdownFiles()) {
    if (hits.length >= limit) break;
    if (exclude.has(file.path)) continue;
    const text = await app.vault.cachedRead(file);
    const idx = text.toLowerCase().indexOf(needle);
    if (idx >= 0) {
      const snippet = text.slice(Math.max(0, idx - 80), idx + needle.length + 80).replace(/\s+/g, " ").trim();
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
        limit: { type: "number", description: "Maximum results (default 20)" },
      },
      required: ["query"],
    },
    skipPermission: true,
    handler: async (args: { query: string; limit?: number }) => {
      const limit = Math.min(Math.max(args.limit ?? 20, 1), 100);
      const meta = searchVault(app, args.query, limit);
      const body = meta.length < limit ? await contentSearch(app, args.query, limit - meta.length, new Set(meta.map((m) => m.path))) : [];
      const all = [...meta, ...body];
      return all.length ? JSON.stringify(all, null, 2) : `No notes match "${args.query}".`;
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
    handler: async (args: { path: string }) => truncate(await app.vault.cachedRead(getFile(app, safeVaultPath(args.path)))),
  });

  const list = defineTool("vault_list", {
    title: "List folder",
    description: "List notes and subfolders in a vault folder. Omit folder for the vault root.",
    parameters: {
      type: "object",
      properties: { folder: { type: "string", description: "Vault-relative folder path" } },
    },
    skipPermission: true,
    handler: async (args: { folder?: string }) => {
      const path = args.folder?.trim() ? safeVaultPath(args.folder) : "/";
      const folder = path === "/" ? app.vault.getRoot() : app.vault.getAbstractFileByPath(path);
      if (!(folder instanceof TFolder)) throw new Error(`No folder at "${path}".`);
      const entries = folder.children
        .filter((c) => !c.name.startsWith("."))
        .map((c) => (c instanceof TFolder ? `${c.path}/` : c.path))
        .sort();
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
      if (!file) return "No note is open.";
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
    handler: async (args: { path: string; content: string }) => {
      let path = safeVaultPath(args.path);
      if (!/\.[a-z0-9]+$/i.test(path)) path += ".md";
      if (app.vault.getAbstractFileByPath(path)) throw new Error(`"${path}" already exists. Use vault_edit_note instead.`);
      await ensureFolder(app, path);
      await app.vault.create(path, args.content ?? "");
      return `Created ${path}`;
    },
  });

  const edit = defineTool("vault_edit_note", {
    title: "Edit note",
    description:
      "Edit an existing note. Provide `find` and `replace` to change one exact passage, or only `content` to replace the whole note.",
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
    handler: async (args: { path: string; find?: string; replace?: string; content?: string }) => {
      const file = getFile(app, safeVaultPath(args.path));
      if (typeof args.find === "string" && args.find.length) {
        let count = 0;
        await app.vault.process(file, (text) => {
          count = text.split(args.find as string).length - 1;
          return count === 1 ? text.replace(args.find as string, () => args.replace ?? "") : text;
        });
        if (count !== 1) throw new Error(count === 0 ? "`find` text not found." : `\`find\` text occurs ${count} times; make it unique.`);
        return `Edited ${file.path}`;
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
    handler: async (args: { path: string; content: string }) => {
      const path = safeVaultPath(args.path);
      const existing = app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) {
        await app.vault.process(existing, (text) => (text.endsWith("\n") || !text ? text : `${text}\n`) + args.content);
        return `Appended to ${path}`;
      }
      await ensureFolder(app, path);
      await app.vault.create(path, args.content);
      return `Created ${path}`;
    },
  });

  return [search, read, list, active, create, edit, append];
}
