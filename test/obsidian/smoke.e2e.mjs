import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import manifest from "../../manifest-beta.json" with { type: "json" };

describe("BRAT release install", () => {
  before(async () => {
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

    await browser.executeObsidianCommand(`${manifest.id}:open-chat`);
    await $(".gcv-dot--ready").waitForExist();
  });

  it("fits the welcome content without overflow and scrolls when the pane is short", async () => {
    const sizes = await browser.executeObsidian(() => {
      const scroller = document.querySelector(".gcv-messages");
      const lastButton = scroller.querySelector(".gcv-suggestion:last-child");
      const originalStyle = scroller.getAttribute("style");
      try {
        scroller.style.width = "382px";
        scroller.style.boxSizing = "border-box";
        scroller.style.flex = "0 0 280px";
        const fit = { client: scroller.clientHeight, scroll: scroller.scrollHeight };
        scroller.style.flex = "0 0 140px";
        scroller.scrollTop = scroller.scrollHeight;
        const short = {
          client: scroller.clientHeight,
          scroll: scroller.scrollHeight,
          top: scroller.scrollTop,
          buttonBottom: lastButton.getBoundingClientRect().bottom,
          scrollerBottom: scroller.getBoundingClientRect().bottom,
        };
        return { fit, short };
      } finally {
        if (originalStyle === null) scroller.removeAttribute("style");
        else scroller.setAttribute("style", originalStyle);
        scroller.scrollTop = 0;
      }
    });
    assert.ok(sizes.fit.scroll <= sizes.fit.client, `Welcome overflows at 280px: ${JSON.stringify(sizes.fit)}`);
    assert.ok(sizes.short.scroll > sizes.short.client && sizes.short.top > 0);
    assert.ok(sizes.short.buttonBottom <= sizes.short.scrollerBottom);
  });

  it("opens settings and reads a vault note through the SDK", async () => {
    const main = await browser.getWindowHandle();
    // WebDriver cannot inspect macOS native menus.
    await browser.executeObsidian(({ obsidian }) => {
      const original = obsidian.Menu.prototype.showAtMouseEvent;
      obsidian.Menu.prototype.showAtMouseEvent = function (event) {
        obsidian.Menu.prototype.showAtMouseEvent = original;
        this.setUseNativeMenu(false);
        return original.call(this, event);
      };
    });
    await $('.gcv-header [aria-label="More options"]').click();
    await $('//*[contains(concat(" ", normalize-space(@class), " "), " menu-item-title ") and normalize-space(.)="Settings"]').click();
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
    await $('.gcv-send[aria-label="Send"]').click();
    await expect($(".gcv-permission")).toHaveText(expect.stringContaining("Edit file fixture.md"));
    await $(".gcv-permission .mod-warning").click();
    await expect($(".gcv-messages")).toHaveText(expect.stringContaining("Complete answer."));

    const note = readFileSync(resolve(process.env.HOME, "vault/fixture.md"), "utf8");
    const log = readFileSync(process.env.FAKE_LOG, "utf8");
    assert.match(log, new RegExp(`callback .*"requestId":"read-note".*"result":"${note}"`));
    assert.match(log, /callback .*"kind":"reject"/);
  });

  it("expands vault activity from the keyboard in a narrow chat", async () => {
    await browser.executeObsidian(({ app }, id) => {
      app.plugins.getPlugin(id).store.setState({ messages: [{
        id: "reply", role: "assistant", content: "The sample notes describe two moons.",
        toolCalls: [
          { id: "s", name: "vault_search", status: "done", args: { query: "moons" } },
          { id: "r", name: "vault_read_note", status: "done", args: { path: "Phobos.md" } },
          { id: "t", name: "vault_read_note", status: "done", args: { path: "Deimos.md" } },
        ],
      }] });
      document.querySelector(".gcv-msg--assistant").style.width = "175px";
      document.querySelector(".gcv-activity > summary").focus();
    }, manifest.id);
    const activity = $(".gcv-activity");
    assert.equal(await activity.getProperty("open"), false);
    await browser.keys("Enter");
    assert.equal(await activity.getProperty("open"), true);
    await $(".gcv-vault-activity > summary").click();
    const group = $(".gcv-vault-activity");
    assert.equal(await group.getProperty("open"), true);
    assert.ok(await group.getProperty("scrollWidth") <= await group.getProperty("clientWidth"));
    await browser.keys("Space");
    assert.equal(await group.getProperty("open"), false);
  });
});
