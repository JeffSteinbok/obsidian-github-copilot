import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { App, FileSystemAdapter, MarkdownView, TExternalFile, TFile, TFolder } from "../__mocks__/obsidian";
import { createVaultTools, safeVaultPath, searchVault } from "./vaultTools";

describe("safeVaultPath", () => {
  it.each(["/absolute/note.md", "C:/x.md", "../x.md", "a/../../x.md", ".obsidian/plugins/x.md", ".OBSIDIAN/file.md", "notes/draft. /note.md", ""])("rejects %j", (p) => {
    expect(() => safeVaultPath(p, ".obsidian")).toThrow();
  });
  it("normalizes valid relative paths", () => {
    expect(safeVaultPath("Notes\\Today.md", ".obsidian")).toBe("Notes/Today.md");
  });
  it("excludes custom vault configuration directories", () => {
    expect(() => safeVaultPath("Settings/note.md", "settings")).toThrow();
  });
  it.skipIf(process.platform !== "win32").each(["CON", "nul.md", "COM1", "folder/lpt9.txt", "COM¹.md", "aux/note.md"])(
    "rejects the Windows reserved name %s", (path) => {
      expect(() => safeVaultPath(path, ".obsidian")).toThrow(/off limits/);
    },
  );
  it.skipIf(process.platform !== "win32").each(["CONSOLE.md", "COM10.md", "folder/nulled.md"])(
    "allows the non-reserved Windows name %s", (path) => {
      expect(safeVaultPath(path, ".obsidian")).toBe(path);
    },
  );
});

describe("vault_edit_note", () => {
  const setup = (text: string) => {
    const app = new App();
    const file = new TFile("a.md");
    app.vault.getFileByPath.mockReturnValue(file);
    let result = text;
    app.vault.process.mockImplementation(async (_f: TFile, fn: (t: string) => string) => (result = fn(result)));
    app.vault.modify.mockImplementation(async (_file: TFile, content: string) => { result = content; });
    const edit = createVaultTools(app as unknown as import("obsidian").App).find((tool) => tool.name === "vault_edit_note")!;
    return { app, edit, get: () => result };
  };

  it("replaces a unique passage", async () => {
    const { edit, get } = setup("one two three");
    await expect(edit.handler({ path: "a.md", find: "two", replace: "2" }))
      .resolves.toBe("Edited a.md\n\nPrevious content:\none two three");
    expect(get()).toBe("one 2 three");
  });

  describe("open note edits", () => {
    it("uses a minimal editor range for passage edits, appends, and full replacements", async () => {
      const app = new App();
      const file = new TFile("a.md");
      app.vault.getFileByPath.mockReturnValue(file);
      app.vault.getAbstractFileByPath.mockReturnValue(file);
      let text = "one two three";
      const selection = { anchor: 2, head: 2 };
      const folds = [0];
      const editor = {
        getValue: () => text,
        offsetToPos: (offset: number) => ({ line: 0, ch: offset }),
        replaceRange: vi.fn((replacement: string, from: { ch: number }, to: { ch: number }) => {
          text = text.slice(0, from.ch) + replacement + text.slice(to.ch);
        }),
        selection, folds,
      };
      const view = new MarkdownView();
      view.file = file;
      view.editor = editor as unknown as import("obsidian").Editor;
      app.workspace.getLeavesOfType.mockReturnValue([{ view }]);
      const tools = createVaultTools(app as unknown as import("obsidian").App);
      const edit = tools.find((tool) => tool.name === "vault_edit_note")!;
      const append = tools.find((tool) => tool.name === "vault_append_note")!;

      await expect(edit.handler({ path: "a.md", find: text, replace: "new" }))
        .rejects.toThrow(/Full replacements require approval/);
      expect(editor.replaceRange).not.toHaveBeenCalled();
      await edit.handler({ path: "a.md", find: "two", replace: "2" });
      expect(editor.replaceRange).toHaveBeenLastCalledWith("2", { line: 0, ch: 4 }, { line: 0, ch: 7 });
      await append.handler({ path: "a.md", content: "four" });
      expect(editor.replaceRange).toHaveBeenLastCalledWith("\nfour", { line: 0, ch: 11 }, { line: 0, ch: 11 });
      await edit.handler({ path: "a.md", content: "one 2 THREE\nfour" });
      expect(editor.replaceRange).toHaveBeenLastCalledWith("THREE", { line: 0, ch: 6 }, { line: 0, ch: 11 });
      expect(text).toBe("one 2 THREE\nfour");
      expect(editor.selection).toBe(selection);
      expect(editor.folds).toBe(folds);
      expect(app.vault.process).not.toHaveBeenCalled();
      expect(app.vault.modify).not.toHaveBeenCalled();
    });

    it("uses atomic vault processing for a background replacement", async () => {
      const app = new App();
      app.vault.getFileByPath.mockReturnValue(new TFile("a.md"));
      app.vault.process.mockImplementation(async (_file: TFile, update: (text: string) => string) => update("original"));
      const edit = createVaultTools(app as unknown as import("obsidian").App).find((tool) => tool.name === "vault_edit_note")!;
      await edit.handler({ path: "a.md", content: "replacement" });
      await expect(app.vault.process.mock.results[0].value).resolves.toBe("replacement");
      expect(app.vault.modify).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["whole note", "whole note"],
    ["\nwhole note", "whole note"],
    ["  whole note", "whole note"],
    ["\uFEFFwhole note", "whole note"],
    ["whole note", "\uFEFFwhole note"],
    ["line one\r\nline two", "line one\nline two"],
    ["line one\rline two", "line one\nline two"],
    ["Cafe\u0301", "Café"],
    ["Café", "Cafe\u0301"],
    ["whole note\n", "whole note"],
    ["whole note  \t\r\n", "whole note "],
    ["whole note", "whole note\n"],
  ])("requires approval when %j is covered by %j after normalization", async (text, find) => {
    const { edit, get } = setup(text);
    await expect(edit.handler({ path: "a.md", find, replace: "new" }))
      .rejects.toThrow(/Full replacements require approval/);
    expect(get()).toBe(text);
    await expect(edit.handler({ path: "a.md", content: "new" })).resolves.toBe("Replaced content of a.md");
    expect(get()).toBe("new");
  });

  it.each([90, 91])("requires approval when a passage covers %i%% of the normalized note", async (length) => {
    const note = `\uFEFF\r\n  ${"x".repeat(length)}${"y".repeat(100 - length)}  \r\n`;
    const { edit, get } = setup(note);
    await expect(edit.handler({ path: "a.md", find: "x".repeat(length), replace: "new" }))
      .rejects.toThrow(/Full replacements require approval/);
    expect(get()).toBe(note);
  });

  it("allows an exact passage just below the threshold and preserves the rest verbatim", async () => {
    const { edit, get } = setup(`\uFEFF\r\n${"x".repeat(89)}${"y".repeat(11)} \r\n`);
    await expect(edit.handler({ path: "a.md", find: "x".repeat(89), replace: "new" })).resolves.toMatch(/^Edited a.md/);
    expect(get()).toBe(`\uFEFF\r\nnew${"y".repeat(11)} \r\n`);
  });

  it.each([
    { find: "", replace: "new" },
    { find: "one", replace: "new", content: "other" },
  ])("rejects invalid targeted edit %j without changing the note", async (args) => {
    const { edit, get } = setup("one two");
    await expect(edit.handler({ path: "a.md", ...args })).rejects.toThrow(/either a non-empty find/);
    expect(get()).toBe("one two");
  });

  it("reports the 60,000-character limit on previous content", async () => {
    const previous = "x".repeat(60_000);
    const { edit } = setup(previous + "target");
    await expect(edit.handler({ path: "a.md", find: "target", replace: "new" }))
      .resolves.toBe(`Edited a.md\n\nPrevious content:\n${previous}\n\n…[truncated 6 characters]`);
  });

  it("refuses ambiguous or missing matches without changing the note", async () => {
    const { edit, get } = setup("x x");
    await expect(edit.handler({ path: "a.md", find: "x", replace: "y" })).rejects.toThrow(/more than once/);
    await expect(edit.handler({ path: "a.md", find: "z", replace: "y" })).rejects.toThrow(/not found/);
    await expect(edit.handler({ path: "a.md", find: "missing long text", replace: "y" })).rejects.toThrow(/not found/);
    expect(get()).toBe("x x");
  });

  it("rejects overlapping matches and non-note paths", async () => {
    const { edit, get } = setup("aaa");
    await expect(edit.handler({ path: "a.md", find: "aa", replace: "b" })).rejects.toThrow(/more than once/);
    await expect(edit.handler({ path: "script.js", content: "example" })).rejects.toThrow(/Only Markdown notes/);
    expect(get()).toBe("aaa");
  });
});

describe("vault_search", () => {
  it("finds separate query terms in note bodies and requires every term", async () => {
    const app = new App();
    const matches = [new TFile("matching.md"), new TFile("partial.md")];
    app.vault.getMarkdownFiles.mockReturnValue(matches);
    app.vault.cachedRead.mockImplementation(async (file: TFile) =>
      file.path === "matching.md" ? "Alpha appears first, and omega appears later." : "Alpha appears without the second word.",
    );
    const search = createVaultTools(app as unknown as import("obsidian").App).find((tool) => tool.name === "vault_search")!;

    const result = await search.handler({ query: "alpha omega" });

    expect(JSON.parse(result)).toEqual([
      expect.objectContaining({ path: "matching.md", snippet: expect.stringContaining("Alpha appears first") }),
    ]);
  });

  it("ranks path matches above metadata and breaks equal scores by path", async () => {
    const app = new App();
    app.vault.getMarkdownFiles.mockReturnValue([
      new TFile("z-heading.md"), new TFile("c.md"), new TFile("alpha.md"), new TFile("b.md"), new TFile("a.md"),
    ]);
    const position = { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 6, offset: 6 } };
    app.metadataCache.getFileCache
      .mockReturnValueOnce({ headings: [{ heading: "Alpha", level: 1, position }] })
      .mockReturnValueOnce({ frontmatter: { aliases: ["Alpha", 123], position } })
      .mockReturnValueOnce(null)
      .mockReturnValueOnce({ tags: [{ tag: "#Alpha", position }] })
      .mockReturnValueOnce({ frontmatter: { aliases: "Alpha", position } });
    const search = createVaultTools(app as unknown as import("obsidian").App).find((tool) => tool.name === "vault_search")!;
    expect(JSON.parse(await search.handler({ query: "alpha", limit: 4 }))).toEqual([
      { path: "alpha.md", score: 3 },
      { path: "a.md", score: 2 },
      { path: "b.md", score: 2 },
      { path: "c.md", score: 2 },
    ]);
    expect(app.vault.cachedRead).not.toHaveBeenCalled();
  });

  it("checks a shared folder once and only checks ranked candidates when metadata fills the result", async () => {
    const app = new App();
    const adapter = new FileSystemAdapter();
    const path = vi.spyOn(adapter, "getFullPath");
    app.vault.adapter = adapter;
    app.vault.getMarkdownFiles.mockReturnValue([
      new TFile("Notes/alpha-1.md"), new TFile("Notes/alpha-2.md"),
      new TFile("Notes/alpha-3.md"), new TFile("Elsewhere/unrelated.md"),
    ]);
    const search = createVaultTools(app as unknown as import("obsidian").App).find((tool) => tool.name === "vault_search")!;

    expect(JSON.parse(await search.handler({ query: "alpha", limit: 2 }))).toEqual([
      { path: "Notes/alpha-1.md", score: 3 }, { path: "Notes/alpha-2.md", score: 3 },
    ]);
    expect(path.mock.calls.flat()).toEqual(["Notes", "Notes/alpha-1.md", "Notes/alpha-2.md"]);
    expect(app.vault.cachedRead).not.toHaveBeenCalled();

    path.mockClear();
    await search.handler({ query: "alpha", limit: 2 });
    expect(path).toHaveBeenCalledWith("Notes");
  });

  it.skipIf(process.platform === "win32")("skips linked candidates before ranking or reading them", async () => {
    const root = await mkdtemp(join(tmpdir(), "gcv-search-test-"));
    try {
      await mkdir(join(root, "real"));
      await writeFile(join(root, "real", "alpha.md"), "alpha body");
      await symlink(join(root, "real"), join(root, "linked"));
      const app = new App();
      app.vault.adapter = new FileSystemAdapter(root);
      app.vault.getMarkdownFiles.mockReturnValue([new TFile("linked/alpha.md"), new TFile("real/alpha.md")]);
      app.vault.cachedRead.mockResolvedValue("alpha body");
      const search = createVaultTools(app as unknown as import("obsidian").App).find((tool) => tool.name === "vault_search")!;

      expect(JSON.parse(await search.handler({ query: "alpha", limit: 1 }))).toEqual([{ path: "real/alpha.md", score: 3 }]);
      expect(JSON.parse(await search.handler({ query: "body" }))).toEqual([
        { path: "real/alpha.md", score: 1, snippet: "alpha body" },
      ]);
      expect(app.vault.cachedRead).toHaveBeenCalledOnce();
      expect(app.vault.cachedRead).toHaveBeenCalledWith(expect.objectContaining({ path: "real/alpha.md" }));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("yields while scanning large vaults", async () => {
    const app = new App();
    app.vault.getMarkdownFiles.mockReturnValue(
      Array.from({ length: 205 }, (_, index) => new TFile(`note-${index}.md`)),
    );
    let timerFired = false;
    setTimeout(() => { timerFired = true; }, 0);
    app.metadataCache.getFileCache.mockImplementation(() => {
      if (app.metadataCache.getFileCache.mock.calls.length === 101) {
        expect(timerFired).toBe(true);
      }
      return null;
    });

    await searchVault(app as unknown as import("obsidian").App, "no-match");

    expect(app.metadataCache.getFileCache).toHaveBeenCalledTimes(205);
  });
});

describe("vault path safety", () => {
  it.skipIf(process.platform !== "win32")("rejects reads, edits and search through a real Windows junction", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gcv-vault-junction-"));
    try {
      const vault = join(directory, "vault");
      const outside = join(directory, "outside");
      await mkdir(vault);
      await mkdir(outside);
      await writeFile(join(outside, "alpha.md"), "private alpha");
      await symlink(outside, join(vault, "linked"), "junction");

      const app = new App();
      app.vault.adapter = new FileSystemAdapter(vault);
      app.vault.getFileByPath.mockReturnValue(new TFile("linked/alpha.md"));
      app.vault.getMarkdownFiles.mockReturnValue([new TFile("linked/alpha.md")]);
      const tools = createVaultTools(app as unknown as import("obsidian").App);
      const read = tools.find((tool) => tool.name === "vault_read_note")!;
      const edit = tools.find((tool) => tool.name === "vault_edit_note")!;
      const search = tools.find((tool) => tool.name === "vault_search")!;

      await expect(read.handler({ path: "linked/alpha.md" })).rejects.toThrow(/Linked or special files/);
      await expect(edit.handler({ path: "linked/alpha.md", content: "changed" })).rejects.toThrow(/Linked or special files/);
      expect(await search.handler({ query: "alpha" })).toContain("No notes match");
      expect(app.vault.cachedRead).not.toHaveBeenCalled();
      expect(app.vault.process).not.toHaveBeenCalled();
      expect(await readFile(join(outside, "alpha.md"), "utf8")).toBe("private alpha");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("refuses to edit a symlinked note", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gcv-vault-test-"));
    try {
      const outside = join(directory, "outside.md");
      await writeFile(outside, "keep this content");
      await symlink(outside, join(directory, "linked.md"));

      const app = new App();
      app.vault.adapter = new FileSystemAdapter(directory);
      app.vault.getFileByPath.mockReturnValue(new TFile("linked.md"));
      const edit = createVaultTools(app as unknown as import("obsidian").App).find((tool) => tool.name === "vault_edit_note")!;

      await expect(edit.handler({ path: "linked.md", content: "changed" })).rejects.toThrow(/Linked or special files/);
      expect(await readFile(outside, "utf8")).toBe("keep this content");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("rejects reads and writes through a hard-linked note", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gcv-vault-hardlink-"));
    try {
      const vault = join(directory, "vault");
      const original = join(directory, "outside.md");
      await mkdir(vault);
      await writeFile(original, "private note");
      await link(original, join(vault, "linked.md"));

      const app = new App();
      app.vault.adapter = new FileSystemAdapter(vault);
      app.vault.getFileByPath.mockReturnValue(new TFile("linked.md"));
      const tools = createVaultTools(app as unknown as import("obsidian").App);
      const read = tools.find((tool) => tool.name === "vault_read_note")!;
      const edit = tools.find((tool) => tool.name === "vault_edit_note")!;

      await expect(read.handler({ path: "linked.md" })).rejects.toThrow(/Linked or special files/);
      await expect(edit.handler({ path: "linked.md", content: "changed" })).rejects.toThrow(/Linked or special files/);
      expect(app.vault.cachedRead).not.toHaveBeenCalled();
      expect(app.vault.modify).not.toHaveBeenCalled();
      expect(await readFile(original, "utf8")).toBe("private note");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

});

describe("vault tools", () => {
  const setup = () => {
    const app = new App();
    const tools = createVaultTools(app as unknown as import("obsidian").App);
    const tool = (name: string) => {
      const found = tools.find((item) => item.name === name);
      if (!found) throw new Error(`Missing tool ${name}`);
      return found.handler;
    };
    return { app, tool };
  };

  it("creates notes and folders but never overwrites an existing note", async () => {
    const { app, tool } = setup();
    expect(await tool("vault_create_note")({ path: "Projects/Plan", content: "Plan" })).toBe("Created Projects/Plan.md");
    expect(app.vault.createFolder).toHaveBeenCalledWith("Projects");
    expect(app.vault.create).toHaveBeenCalledWith("Projects/Plan.md", "Plan");
    app.vault.getAbstractFileByPath.mockReturnValue(new TFile("Projects/Plan.md"));
    await expect(tool("vault_create_note")({ path: "Projects/Plan.md", content: "new" })).rejects.toThrow(/already exists/);
    expect(app.vault.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["existing text", "existing text\nadded"],
    ["existing text\n", "existing text\nadded"],
    ["", "added"],
  ])("appends with a single separating newline", async (initial, expected) => {
    const { app, tool } = setup();
    const file = new TFile("note.md");
    app.vault.getAbstractFileByPath.mockReturnValue(file);
    app.vault.process.mockImplementation(async (_file: TFile, callback: (text: string) => string) => callback(initial));
    expect(await tool("vault_append_note")({ path: "note", content: "added" })).toBe("Appended to note.md");
    await expect(app.vault.process.mock.results[0].value).resolves.toBe(expected);
    expect(app.vault.create).not.toHaveBeenCalled();
  });

  it("creates a missing note when appending, and rejects external files", async () => {
    const { app, tool } = setup();
    expect(await tool("vault_append_note")({ path: "notes/new", content: "text" })).toBe("Created notes/new.md");
    expect(app.vault.createFolder).toHaveBeenCalledWith("notes");
    expect(app.vault.create).toHaveBeenCalledWith("notes/new.md", "text");
    app.vault.getAbstractFileByPath.mockReturnValue(new TExternalFile("external.md"));
    await expect(tool("vault_append_note")({ path: "external.md", content: "text" })).rejects.toThrow(/Only vault notes/);
  });

  it("reads and truncates notes, while rejecting missing notes", async () => {
    const { app, tool } = setup();
    const file = new TFile("note.md");
    app.vault.getFileByPath.mockReturnValue(file);
    app.vault.cachedRead.mockResolvedValue("x".repeat(60_005));
    const result = await tool("vault_read_note")({ path: "note.md" });
    expect(result).toBe(`${"x".repeat(60_000)}\n\n…[truncated 5 characters]`);
    app.vault.getFileByPath.mockReturnValue(null);
    await expect(tool("vault_read_note")({ path: "missing.md" })).rejects.toThrow(/No vault note/);
  });

  it("lists visible Markdown notes and folders only", async () => {
    const { app, tool } = setup();
    app.vault.configDir = "Settings";
    const root = new TFolder("");
    root.children = [
      new TFile("Note.md"), new TFile("image.png"), new TFile(".hidden.md"),
      new TFolder("Projects"), new TFolder(".obsidian"), new TFolder("SETTINGS"), new TExternalFile("external.md"),
    ];
    app.vault.getRoot.mockReturnValue(root);
    expect(await tool("vault_list")({})).toBe("Note.md\nProjects/");
    await expect(tool("vault_list")({ folder: "settings" })).rejects.toThrow(/off limits/);
  });

  it("validates tool arguments and search limits", async () => {
    const { tool } = setup();
    await expect(tool("vault_create_note")(null)).rejects.toThrow(/arguments must be an object/);
    await expect(tool("vault_create_note")({ path: "note", content: 3 })).rejects.toThrow(/string for content/);
    await expect(tool("vault_search")({ query: "", limit: 1 })).rejects.toThrow(/search query/);
    await expect(tool("vault_search")({ query: "x", limit: 1.5 })).rejects.toThrow(/integer/);
  });
});

it("uses vault-relative lstat and rejects a linked parent before reading any note", async () => {
  const app = new App();
  const lstat = vi.fn(async () => ({
    isSymbolicLink: () => true,
    isDirectory: () => false,
    isFile: () => false,
    nlink: 1,
  }));
  const read = createVaultTools(app as unknown as import("obsidian").App, { lstat }).find((tool) => tool.name === "vault_read_note")!;
  await expect(read.handler({ path: "Parent/Child/note.md" })).rejects.toThrow(/Linked or special/);
  expect(lstat.mock.calls).toEqual([["Parent"]]);
  expect(app.vault.cachedRead).not.toHaveBeenCalled();
});

it("requires a local adapter for the default filesystem", async () => {
  const app = new App();
  Object.assign(app.vault, { adapter: {} });
  const read = createVaultTools(app as unknown as import("obsidian").App).find((tool) => tool.name === "vault_read_note")!;
  await expect(read.handler({ path: "note.md" })).rejects.toThrow(/local desktop vault/);
});

it("reads the active note only after validating its vault path and filesystem entry", async () => {
  const app = new App();
  const file = new TFile("note.md");
  app.workspace.getActiveFile.mockReturnValue(file);
  app.vault.cachedRead.mockResolvedValue("note text");
  const lstat = vi.fn(async () => ({
    isSymbolicLink: () => false,
    isDirectory: () => false,
    isFile: () => true,
    nlink: 1,
  }));
  const active = createVaultTools(app as unknown as import("obsidian").App, { lstat }).find((tool) => tool.name === "vault_active_note")!;
  await expect(active.handler({})).resolves.toBe("Path: note.md\n\nnote text");
  expect(lstat.mock.calls).toEqual([["note.md"]]);
  app.workspace.getActiveFile.mockReturnValue(new TFile(".obsidian/note.md"));
  await expect(active.handler({})).resolves.toBe("No vault note is open.");
  expect(lstat).toHaveBeenCalledOnce();
});
