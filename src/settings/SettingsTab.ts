import { PluginSettingTab, Setting, type App } from "obsidian";
import type GitHubCopilotVaultPlugin from "../main";
import { resolveCliPath, resolveNodePath } from "../services/cliPath";
import { LOG_LEVELS, logDirectory, type LogLevel } from "../services/logger";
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
    containerEl.createEl("h2", { text: "GitHub Copilot Vault Agent" });

    const status = containerEl.createDiv({ cls: "gcv-settings-status" });
    const detected = resolveCliPath(settings.cliPath);
    status.createEl("div", {
      text:
        state.connection === "ready"
          ? `Connected · Copilot CLI ${state.cliVersion ?? ""}${state.login ? ` · signed in as ${state.login}` : ""}`
          : state.connection === "error"
            ? `Not connected: ${state.connectionError ?? "unknown error"}`
            : "Not connected yet. Open the chat panel to start.",
    });

    new Setting(containerEl).setName("Connection").setHeading();

    const nodePath = resolveNodePath(settings.nodePath);
    new Setting(containerEl)
      .setName("Node.js path")
      .setDesc(nodePath ? `Executable: ${nodePath}` : "Leave empty to auto-detect, or enter the full path to standalone Node.js 22.12 or newer.")
      .addText((text) =>
        text.setValue(settings.nodePath).onChange(async (value) => {
          await this.plugin.updateSettings({ nodePath: value.trim() });
        }),
      );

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
      .setName("Allow note changes without approval")
      .setDesc("Let Copilot create, edit and append to Markdown notes through Obsidian without asking. Raw file writes, shell commands and other tools still ask.")
      .addToggle((toggle) =>
        toggle.setValue(settings.allowNoteEditsWithoutApproval).onChange(async (value) => {
          await this.plugin.updateSettings({ allowNoteEditsWithoutApproval: value });
        }),
      );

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

    new Setting(containerEl)
      .setName("Diagnostic log level")
      .setDesc(`Local only: ${logDirectory()}. Two files, up to 1 MiB each. Prompts, note content and credentials are not logged.`)
      .addDropdown((dropdown) => {
        for (const level of LOG_LEVELS) dropdown.addOption(level, level.charAt(0).toUpperCase() + level.slice(1));
        dropdown.setValue(settings.logLevel).onChange(async (level) => {
          if (LOG_LEVELS.some((value) => value === level)) await this.plugin.updateSettings({ logLevel: level as LogLevel });
        });
      });
  }
}
