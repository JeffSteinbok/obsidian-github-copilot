import { PluginSettingTab, Setting, type App } from "obsidian";
import type GitHubCopilotVaultPlugin from "../main";
import { resolveCliPath } from "../services/cliPath";
import { FALLBACK_MODEL_OPTIONS, labelFor } from "../services/models";

export class CopilotVaultSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: GitHubCopilotVaultPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    const settings = this.plugin.settings;
    const state = this.plugin.store.getState();
    containerEl.empty();

    const status = containerEl.createDiv({ cls: "gcv-settings-status" });
    const detected = resolveCliPath(settings.cliPath);
    status.createEl("div", {
      text:
        state.connection === "ready"
          ? `Connected · Copilot CLI ${state.cliVersion ?? ""}${state.login ? ` · signed in as ${state.login}` : ""}`
          : state.connection === "error"
            ? `Not connected: ${state.connectionError ?? "unknown error"}`
            : "Not connected yet. Open the Copilot panel to start.",
    });

    new Setting(containerEl).setName("Connection").setHeading();

    new Setting(containerEl)
      .setName("Copilot CLI path")
      .setDesc(detected ? `Leave empty to auto-detect. Detected: ${detected}` : "Leave empty to auto-detect. No CLI found in common locations.")
      .addText((text) =>
        text
          .setPlaceholder("~/.local/bin/copilot")
          .setValue(settings.cliPath)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ cliPath: value.trim() });
          }),
      )
      .addButton((btn) =>
        btn.setButtonText("Reconnect").onClick(async () => {
          await this.plugin.service.reconnect();
          this.display();
        }),
      );

    new Setting(containerEl)
      .setName("Connection timeout")
      .setDesc("Seconds to wait for the CLI to start or a chat to open before showing an error.")
      .addSlider((s) =>
        s
          .setLimits(10, 120, 5)
          .setValue(settings.connectTimeoutSeconds)
          .setDynamicTooltip()
          .onChange(async (value) => this.plugin.updateSettings({ connectTimeoutSeconds: value })),
      );

    new Setting(containerEl)
      .setName("Use my Copilot configuration")
      .setDesc("Load your MCP servers, skills and custom agents from ~/.copilot, as the CLI does. Applies to new chats.")
      .addToggle((t) =>
        t.setValue(settings.loadUserConfig).onChange(async (value) => {
          await this.plugin.updateSettings({ loadUserConfig: value });
          this.plugin.service.markSessionStale();
        }),
      );

    new Setting(containerEl).setName("Chat").setHeading();

    new Setting(containerEl)
      .setName("Default model")
      .setDesc("Includes Copilot Fusion tiers. You can also switch from the chat panel.")
      .addDropdown((dd) => {
        dd.addOption("", "Default");
        const models = state.models.length ? state.models : FALLBACK_MODEL_OPTIONS;
        for (const o of models) dd.addOption(o.value, o.label);
        if (settings.model && !models.some((o) => o.value === settings.model)) dd.addOption(settings.model, labelFor(settings.model, []));
        dd.setValue(settings.model).onChange(async (value) => {
          await this.plugin.updateSettings({ model: value });
          await this.plugin.service.setModel(value);
        });
      });

    new Setting(containerEl)
      .setName("Default mode")
      .setDesc("Ask: read-only answers about your notes. Agent: can create and edit notes, with your approval.")
      .addDropdown((dd) =>
        dd
          .addOption("ask", "Ask")
          .addOption("agent", "Agent")
          .setValue(settings.mode)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ mode: value as "ask" | "agent" });
            this.plugin.store.setState({ mode: value as "ask" | "agent" });
            this.plugin.service.markSessionStale();
          }),
      );

    new Setting(containerEl)
      .setName("Custom instructions")
      .setDesc("Added to every chat, e.g. your note conventions or preferred tone.")
      .addTextArea((ta) => {
        ta.setValue(settings.customInstructions)
          .setPlaceholder("Use ISO dates. Put new meeting notes in Meetings/.")
          .onChange(async (value) => {
            await this.plugin.updateSettings({ customInstructions: value });
            this.plugin.service.markSessionStale();
          });
        ta.inputEl.rows = 5;
        ta.inputEl.addClass("gcv-settings-textarea");
      });
  }
}
