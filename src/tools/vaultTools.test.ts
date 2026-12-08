import { App, TFile } from "obsidian";
import { createVaultTools, safeVaultPath } from "./vaultTools";

describe("safeVaultPath", () => {
  it.each(["/absolute/note.md", "C:/x.md", "../x.md", "a/../../x.md", ".obsidian/plugins/x.md", ".OBSIDIAN/file.md", "notes/draft. /note.md", ""])("rejects %j", (p) => {
    expect(() => safeVaultPath(p)).toThrow();
  });
  it("normalizes valid relative paths", () => {
    expect(safeVaultPath("Notes\\Today.md")).toBe("Notes/Today.md");
  });
  it("excludes custom vault configuration directories", () => {
    expect(() => safeVaultPath("Settings/note.md", "settings")).toThrow();
  });
});

describe("vault_edit_note", () => {
  const setup = (text: string) => {
    const app = new App();
    const file = new TFile("a.md");
    app.vault.getFileByPath.mockReturnValue(file);
    let result = text;
    app.vault.process.mockImplementation(async (_f: TFile, fn: (t: string) => string) => (result = fn(result)));
    const edit = createVaultTools(app as unknown as import("obsidian").App).find((tool) => tool.name === "vault_edit_note")!;
    return { edit, get: () => result };
  };

  it("replaces a unique passage", async () => {
    const { edit, get } = setup("one two three");
    await edit.handler({ path: "a.md", find: "two", replace: "2" });
    expect(get()).toBe("one 2 three");
  });

  it("refuses ambiguous or missing matches without changing the note", async () => {
    const { edit, get } = setup("x x");
    await expect(edit.handler({ path: "a.md", find: "x", replace: "y" })).rejects.toThrow(/more than once/);
    await expect(edit.handler({ path: "a.md", find: "z", replace: "y" })).rejects.toThrow(/not found/);
    expect(get()).toBe("x x");
  });

  it("rejects overlapping matches and non-note paths", async () => {
    const { edit, get } = setup("aaa");
    await expect(edit.handler({ path: "a.md", find: "aa", replace: "b" })).rejects.toThrow(/more than once/);
    await expect(edit.handler({ path: "script.js", content: "example" })).rejects.toThrow(/Only Markdown notes/);
    expect(get()).toBe("aaa");
  });
});
