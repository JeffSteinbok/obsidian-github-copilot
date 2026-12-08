import { App, TFile } from "obsidian";
import { createVaultTools, safeVaultPath } from "./vaultTools";

describe("safeVaultPath", () => {
  it.each(["/etc/passwd", "C:/x.md", "../x.md", "a/../../x.md", ".obsidian/plugins/x.md", ""])("rejects %j", (p) => {
    expect(() => safeVaultPath(p)).toThrow();
  });
  it("normalizes valid relative paths", () => {
    expect(safeVaultPath("Notes\\Today.md")).toBe("Notes/Today.md");
  });
});

describe("vault_edit_note", () => {
  const setup = (text: string) => {
    const app = new App() as any;
    const file = new TFile("a.md");
    app.vault.getAbstractFileByPath.mockReturnValue(file);
    let result = text;
    app.vault.process.mockImplementation(async (_f: TFile, fn: (t: string) => string) => (result = fn(result)));
    const edit = createVaultTools(app).find((t: any) => t.name === "vault_edit_note") as any;
    return { edit, get: () => result };
  };

  it("replaces a unique passage", async () => {
    const { edit, get } = setup("one two three");
    await edit.handler({ path: "a.md", find: "two", replace: "2" });
    expect(get()).toBe("one 2 three");
  });

  it("refuses ambiguous or missing matches without changing the note", async () => {
    const { edit, get } = setup("x x");
    await expect(edit.handler({ path: "a.md", find: "x", replace: "y" })).rejects.toThrow(/2 times/);
    await expect(edit.handler({ path: "a.md", find: "z", replace: "y" })).rejects.toThrow(/not found/);
    expect(get()).toBe("x x");
  });
});
