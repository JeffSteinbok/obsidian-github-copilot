import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import manifest from "../../manifest-beta.json" with { type: "json" };

describe("BRAT release install", () => {
  it("opens chat and settings and reads a vault note through the SDK", async () => {
    // Both versions run serially. Only accept callbacks from this run.
    writeFileSync(process.env.FAKE_LOG, "");
    const expected = browser.getObsidianVersion();
    console.log(`Testing Obsidian ${expected}`);
    const version = await browser.executeObsidian(async ({ app, obsidian }, id, paths) => {
      const plugin = app.plugins.getPlugin(id);
      await plugin.updateSettings(paths);
      return { app: obsidian.apiVersion, plugin: plugin.manifest.version };
    }, manifest.id, { nodePath: process.execPath, cliPath: resolve("test/fixtures/fake-copilot-cli.js") });
    assert.deepEqual(version, { app: expected, plugin: manifest.version });

    const main = await browser.getWindowHandle();
    await browser.executeObsidianCommand(`${manifest.id}:open-chat`);
    await $(".gcv-dot--ready").waitForExist();
    await $('.gcv-header [aria-label="Settings"]').click();
    // Settings can open in a separate window.
    await browser.waitUntil(async () => {
      const settings = (await browser.getWindowHandles()).find(handle => handle !== main);
      if (settings) await browser.switchToWindow(settings);
      return $(".gcv-settings-status").isExisting();
    });
    const status = $(".gcv-settings-status");
    await expect(status).toHaveText(expect.stringContaining("fakeuser"));
    await browser.keys("Escape");
    await browser.switchToWindow(main);

    await $(".gcv-composer__input").setValue("Read fixture.md");
    await $(".gcv-send").click();
    await expect($(".gcv-permission")).toHaveText(expect.stringContaining("Edit file fixture.md"));
    await $(".gcv-permission .mod-warning").click();
    await expect($(".gcv-messages")).toHaveText(expect.stringContaining("Complete answer."));

    const note = readFileSync(resolve(process.env.HOME, "vault/fixture.md"), "utf8");
    const log = readFileSync(process.env.FAKE_LOG, "utf8");
    assert.match(log, new RegExp(`callback .*"requestId":"read-note".*"result":"${note}"`));
    assert.match(log, /callback .*"kind":"denied-interactively-by-user"/);
  });
});
