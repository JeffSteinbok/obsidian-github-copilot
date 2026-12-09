import { PluginSettingTab, type App, type SettingDefinitionItem } from "obsidian";
import type GitHubCopilotVaultPlugin from "../main";
import { resolveCliPath, resolveNodePath } from "../services/cliPath";
import { LOG_LEVELS, logDirectory } from "../services/logger";
import { FALLBACK_MODEL_OPTIONS, labelFor } from "../services/models";

export class CopilotVaultSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: GitHubCopilotVaultPlugin) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const plugin = this.plugin;
    return [
      {
        name: "Connection status",
        searchable: false,
        render: (setting) => {
          setting.settingEl.addClass("gcv-settings-status");
          const state = plugin.store.getState();
          setting.setDesc(
            state.connection === "ready"
              ? `Connected · Copilot CLI ${state.cliVersion ?? ""}${state.login ? ` · signed in as ${state.login}` : ""}`
              : state.connection === "error"
                ? `Not connected: ${state.connectionError ?? "unknown error"}`
                : "Not connected yet. Open the Copilot panel to start.",
          );
        },
      },
      {
        type: "group",
        heading: "Connection",
        items: [
          {
            name: "Node.js path",
            desc: "Leave empty to auto-detect, or enter the full path to standalone Node.js 22.12 or newer.",
            render: (setting) => {
              const nodePath = resolveNodePath(plugin.settings.nodePath);
              if (nodePath) setting.setDesc(`Executable: ${nodePath}`);
              setting.addText((text) => text.setValue(plugin.settings.nodePath)
                .onChange((value) => plugin.updateSettings({ nodePath: value.trim() })));
            },
          },
          {
            name: "Copilot CLI path",
            desc: "Leave empty to auto-detect.",
            render: (setting) => {
              const detected = resolveCliPath(plugin.settings.cliPath);
              setting.setDesc(detected
                ? `Leave empty to auto-detect. Detected: ${detected}`
                : "Leave empty to auto-detect. No CLI found in common locations.");
              setting.addText((text) => text
                .setPlaceholder("~/.local/bin/copilot")
                .setValue(plugin.settings.cliPath)
                .onChange((value) => plugin.updateSettings({ cliPath: value.trim() })));
              setting.addButton((btn) => btn.setButtonText("Reconnect").onClick(async () => {
                await plugin.service.reconnect();
                this.update();
              }));
            },
          },
          {
            name: "Connection timeout",
            desc: "Seconds to wait for the CLI to start or a chat to open before showing an error.",
            render: (setting) => {
              setting.addSlider((slider) => slider
                .setLimits(10, 120, 5)
                .setValue(plugin.settings.connectTimeoutSeconds)
                .onChange((value) => plugin.updateSettings({ connectTimeoutSeconds: value })));
            },
          },
          {
            name: "Use my Copilot configuration",
            desc: "Load your MCP servers, skills and custom agents from ~/.copilot, as the CLI does. Applies to new chats.",
            render: (setting) => {
              setting.addToggle((toggle) => toggle.setValue(plugin.settings.loadUserConfig).onChange(async (value) => {
                await plugin.updateSettings({ loadUserConfig: value });
                plugin.service.markSessionStale();
              }));
            },
          },
        ],
      },
      {
        type: "group",
        heading: "Chat",
        items: [
          {
            name: "Allow note changes without approval",
            desc: "Let Copilot create and append to Markdown notes or replace one exact passage without asking. Replacing an entire note always asks.",
            render: (setting) => {
              setting.addToggle((toggle) => toggle.setValue(plugin.settings.allowNoteEditsWithoutApproval)
                .onChange((value) => plugin.updateSettings({ allowNoteEditsWithoutApproval: value })));
            },
          },
          {
            name: "Default model",
            desc: "Includes Copilot Fusion tiers. You can also switch from the chat panel.",
            render: (setting) => {
              setting.addDropdown((dropdown) => {
                dropdown.addOption("", "Default");
                const { models } = plugin.store.getState();
                const options = models.length ? models : FALLBACK_MODEL_OPTIONS;
                for (const option of options) dropdown.addOption(option.value, option.label);
                const selected = plugin.settings.model;
                if (selected && !options.some((option) => option.value === selected)) {
                  dropdown.addOption(selected, labelFor(selected, []));
                }
                dropdown.setValue(selected).onChange(async (value) => {
                  await plugin.updateSettings({ model: value });
                  await plugin.service.setModel(value);
                });
              });
            },
          },
          {
            name: "Custom instructions",
            desc: "Added to every chat, e.g. your note conventions or preferred tone.",
            render: (setting) => {
              setting.addTextArea((textarea) => {
                textarea.setValue(plugin.settings.customInstructions)
                  .setPlaceholder("Use ISO dates. Put new meeting notes in Meetings/.")
                  .onChange(async (value) => {
                    await plugin.updateSettings({ customInstructions: value });
                    plugin.service.markSessionStale();
                  });
                textarea.inputEl.rows = 5;
                textarea.inputEl.addClass("gcv-settings-textarea");
              });
            },
          },
          {
            name: "Diagnostic log level",
            desc: `Local only: ${logDirectory()}. Two files, up to 1 MiB each. Prompts, note content and credentials are not logged.`,
            render: (setting) => {
              setting.addDropdown((dropdown) => {
                for (const level of LOG_LEVELS) dropdown.addOption(level, level.charAt(0).toUpperCase() + level.slice(1));
                dropdown.setValue(plugin.settings.logLevel).onChange(async (value) => {
                  const level = LOG_LEVELS.find((option) => option === value);
                  if (level) await plugin.updateSettings({ logLevel: level });
                });
              });
            },
          },
        ],
      },
    ];
  }
}
