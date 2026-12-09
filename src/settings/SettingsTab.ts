import { PluginSettingTab, setIcon, type App, type Setting, type SettingDefinitionItem } from "obsidian";
import type GitHubCopilotVaultPlugin from "../main";
import { errorActions } from "../components/ErrorCallout";
import { pathFailure } from "../services/errors";
import { docsUrl } from "../services/docs";
import { resolveCliPath, resolveNodePath, type PathResolution } from "../services/cliPath";
import { LOG_LEVELS, logDirectory } from "../services/logger";
import { FALLBACK_MODEL_OPTIONS, labelFor } from "../services/models";
import type { ChatState } from "../store/chatStore";

export function statusText(state: Pick<ChatState, "connection" | "connectionError" | "nodeVersion" | "cliVersion" | "login">): string {
  const versions = [
    state.cliVersion && `Copilot CLI ${state.cliVersion}`,
    state.nodeVersion && `Node.js ${state.nodeVersion}`,
  ].filter(Boolean);
  const status = state.connection === "ready"
    ? ["Connected", ...versions, state.login && `signed in as ${state.login}`].filter(Boolean).join(" · ")
    : state.connectionError?.message ?? (state.connection === "starting" ? "Starting Copilot…" : "Open the Copilot panel to connect.");
  return state.connection !== "ready" && versions.length ? `${status} (${versions.join(" · ")})` : status;
}

export class CopilotVaultSettingTab extends PluginSettingTab {
  private unsubscribeStatus?: () => void;

  constructor(app: App, private readonly plugin: GitHubCopilotVaultPlugin) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const plugin = this.plugin;
    return [
      {
        name: "Connection status",
        searchable: false,
        render: (setting) => this.renderStatus(setting),
      },
      {
        type: "group",
        heading: "Connection",
        items: [
          {
            name: "Node.js path",
            desc: "Leave empty to auto-detect, or enter the full path to standalone Node.js 22.12 or newer.",
            render: (setting) => {
              this.showPath(setting, resolveNodePath(plugin.settings.nodePath), "node");
              setting.addText((text) => text.setValue(plugin.settings.nodePath).onChange(async (value) => {
                const nodePath = value.trim();
                this.showPath(setting, resolveNodePath(nodePath), "node");
                await plugin.updateSettings({ nodePath });
              }));
            },
          },
          {
            name: "Copilot CLI path",
            desc: "Leave empty to auto-detect.",
            render: (setting) => {
              this.showPath(setting, resolveCliPath(plugin.settings.cliPath), "cli");
              setting.addText((text) => text
                .setPlaceholder("~/.local/bin/copilot")
                .setValue(plugin.settings.cliPath)
                .onChange(async (value) => {
                  const cliPath = value.trim();
                  this.showPath(setting, resolveCliPath(cliPath), "cli");
                  await plugin.updateSettings({ cliPath });
                }));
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
            desc: "Discover your MCP servers from ~/.copilot. Applies to new chats.",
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
      {
        name: "Having trouble?",
        render: (setting) => this.addActions(setting, {
          docs: "troubleshooting", actions: ["open-docs", "report-bug", "copy-diagnostics"],
        }),
      },
    ];
  }

  override hide(): void {
    this.unsubscribeStatus?.();
    this.unsubscribeStatus = undefined;
    super.hide();
  }

  private renderStatus(setting: Setting): void {
    this.unsubscribeStatus?.();
    const render = (state: ReturnType<typeof this.plugin.store.getState>) => {
      setting.setDesc(statusText(state));
      setting.controlEl.empty();
      const stateIcons = { ready: "check-circle-2", error: "alert-triangle", starting: "loader", idle: "info" };
      const icon = setting.controlEl.createSpan({ cls: state.connection === "starting" ? "gcv-spin" : undefined });
      icon.setAttribute("aria-hidden", "true");
      setIcon(icon, stateIcons[state.connection]);
      if (state.connectionError) this.addActions(setting, state.connectionError);
    };
    setting.settingEl.addClass("gcv-settings-status");
    render(this.plugin.store.getState());
    this.unsubscribeStatus = this.plugin.store.subscribe((state, previous) => {
      if (state.connection !== previous.connection || state.connectionError !== previous.connectionError ||
          state.cliVersion !== previous.cliVersion || state.nodeVersion !== previous.nodeVersion) render(state);
    });
  }

  private showPath(setting: Setting, result: PathResolution, runtime: "cli" | "node"): void {
    if ("problem" in result) {
      const error = pathFailure(result, runtime);
      setting.setDesc(error.message);
      setting.descEl.createEl("a", { text: " Open docs", href: docsUrl(error.docs), cls: "external-link" })
        .setAttrs({ target: "_blank", rel: "noopener noreferrer" });
    } else {
      setting.setDesc(`Leave empty to auto-detect. Executable: ${result.path}`);
    }
  }

  private addActions(setting: Setting, error: Parameters<typeof errorActions>[0]): void {
    for (const { action, label, target } of errorActions(error, {
      getWindow: () => this.containerEl.ownerDocument.defaultView,
      service: this.plugin.service, state: this.plugin.store.getState(), pluginVersion: this.plugin.manifest.version,
    })) {
      if (typeof target === "string") {
        setting.controlEl.createEl("a", { text: label, href: target, cls: "external-link" })
          .setAttrs({ target: "_blank", rel: "noopener noreferrer" });
      } else {
        setting.addButton((button) => button.setButtonText(label).onClick(async () => {
          await target();
          if (action === "reconnect") this.update();
        }));
      }
    }
  }
}
