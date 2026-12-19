import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import manifest from "../../manifest-beta.json" with { type: "json" };
import sdk from "../../node_modules/@microsoft/copilot-sdk/package.json" with { type: "json" };
import { endpoint } from "../e2e/endpoint.mjs";

describe("Signed-out Copilot CLI", () => {
  it("reads a note and renders the local model's reply in Vault chat", async () => {
    const home = process.env.HOME;
    const note = readFileSync(resolve(home, "vault/fixture.md"), "utf8");
    const prompt = "Read fixture.md";
    const paths = { nodePath: process.execPath, cliPath: process.env.REAL_CLI };
    assert.ok(paths.cliPath, "Pass the pinned CLI to test/obsidian/run.mjs");
    const model = await endpoint({ oauth: false });
    model.turn = {
      id: "call_read", name: "vault_read_note", args: { path: "fixture.md" },
      // The only way to learn the random note contents is via the CLI's tool result.
      reply: result => `Found note **${result}**`,
    };
    try {
      await browser.executeObsidian(async ({ app, require }, id, bridge, home, baseUrl, paths) => {
        if (require("os").homedir() !== home) throw new Error("Expected an isolated Obsidian home");
        const plugin = app.plugins.getPlugin(id);
        require(bridge).configureBridge(plugin.service, home, baseUrl, false);
        await plugin.updateSettings(paths);
      }, manifest.id, resolve("test/e2e/bridge.cjs"), home, model.url + "/v1", paths);

      await browser.executeObsidianCommand(`${manifest.id}:open-chat`);
      await $(".gcv-dot--ready").waitForExist();
      const version = await browser.executeObsidian(({ app }, id) =>
        app.plugins.getPlugin(id).store.getState().cliVersion, manifest.id);
      assert.equal(version, sdk.copilotCliVersion);
      console.log(`Testing Obsidian ${browser.getObsidianVersion()} with CLI ${version}`);

      await $(".gcv-composer__input").setValue(prompt);
      await $('.gcv-send[aria-label="Send"]').click();
      await expect($(".gcv-msg--user")).toHaveText(prompt);
      const reply = $(".gcv-msg--assistant .gcv-markdown");
      await expect(reply).toHaveText(`Found note ${note}`);
      await expect(reply.$("strong")).toBeDisplayed();
      assert.ok(model.turn.prompt?.includes(prompt), "Missing user prompt in model request");
    } finally {
      try {
        await browser.executeObsidian(({ app }, id) => app.plugins.getPlugin(id).service.dispose(), manifest.id);
      } finally {
        await model.close();
      }
    }
  });
});
