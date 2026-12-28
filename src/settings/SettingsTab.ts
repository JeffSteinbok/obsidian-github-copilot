import { Notice, PluginSettingTab, setIcon, type App, type Setting, type SettingDefinitionItem } from "obsidian";
import type GitHubCopilotVaultPlugin from "../main";
import { renderMcpSignIn } from "./McpSignIn";
import { errorActions } from "../components/ErrorCallout";
import { createIcon } from "../components/Icon";
import { GITHUB_ICON } from "../icons";
import { pathFailure } from "../services/errors";
import { docsUrl } from "../services/docs";
import { resolveCliPath, resolveNodePath, type PathResolution } from "../services/cliPath";
import { LOG_LEVELS } from "../services/logger";
import { FALLBACK_MODEL_OPTIONS, labelFor } from "../services/models";
import type { ChatState } from "../store/chatStore";
import type { ConnectorDiagnostics } from "../services/sdkProtocol";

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

export function connectorDiagnosticsText(result: ConnectorDiagnostics): string {
  const accounts = result.accountCount === undefined ? "unknown" :
    `${result.matchingAccounts ?? "unknown"} matching of ${result.accountCount} eligible`;
  const catalog = result.catalog === "checked" ? `${result.connectedCount} connected` : result.catalog;
  const servers = result.runtimeServerStates
    ? `${result.runtimeServers} (${Object.entries(result.runtimeServerStates).map(([state, count]) => `${state}: ${count}`).join(", ")})`
    : result.runtimeServers;
  const mcp = result.mcpStatus === "checked" || result.mcpStatus === "user-config"
    ? Object.entries(result.mcpServerStates ?? {}).map(([state, count]) => `${state}: ${count}`).join(", ") || "none"
    : result.mcpStatus === "error" ? "unavailable" : "open a chat first";
  return [
    `Discovery: ${result.discovery} · Authentication: ${result.authType}`,
    `Accounts: ${accounts} · Services: ${catalog}`,
    `Chat: ${result.session}${result.sessionMcpToolsAllowed === undefined ? "" : ` · MCP tools: ${result.sessionMcpToolsAllowed ? "allowed" : "not allowed"}`}`,
    result.sessionStatus === "checked" ? `Chat account: ${result.sessionAccount} · Cloud servers: ${servers}` : `Chat status: ${result.sessionStatus}`,
    `Configured MCP servers${result.mcpStatus === "user-config" ? " (user config)" : ""}: ${mcp}`,
    ...(result.mcpPolicyBlocked ? ["Your organization’s policy blocks third-party MCP servers."] : []),
  ].join("\n");
}

function renderServerDetails(parent: HTMLElement, title: string,
    servers: readonly { name: string; state: string; source?: string }[] | undefined): void {
  if (!servers) return;
  const details = parent.createEl("details", { cls: "gcv-connector-details" });
  details.createEl("summary", { text: `${title} (${servers.length})` });
  if (!servers.length) {
    details.createDiv({ text: "None reported." });
    return;
  }
  const list = details.createEl("ul");
  for (const { name, state, source } of servers) {
    list.createEl("li", { text: `${name} — ${state}${source ? ` · ${source}` : ""}` });
  }
}

export class CopilotVaultSettingTab extends PluginSettingTab {
  private unsubscribeStatus?: () => void;
  private statusGeneration = 0;

  constructor(app: App, private readonly plugin: GitHubCopilotVaultPlugin) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const plugin = this.plugin;
    return [
      {
        name: plugin.manifest.name,
        searchable: false,
        render: (setting) => {
          setting.settingEl.addClass("gcv-settings-about");
          setting.setDesc(`Version ${plugin.manifest.version}`);
          const link = setting.descEl.createEl("a", {
            href: "https://github.com/JeffSteinbok/obsidian-github-copilot", cls: "gcv-settings-github",
            attr: { target: "_blank", rel: "noopener noreferrer" },
          });
          createIcon(link, GITHUB_ICON);
          link.appendText("View on GitHub");
          setting.descEl.createDiv({ text: "Unofficial plugin. Not affiliated with GitHub or Microsoft." });
          setting.descEl.createDiv({ text: "Made with ♥ by Jeff Steinbok" });
        },
      },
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
            name: "Agent mode (ACP preview)",
            desc: "Opt in to Copilot CLI agent tools, which can access files and run commands beyond vault tools. ACP does not enforce this plugin's system instructions or configuration-discovery setting. Start a new chat after changing this setting.",
            render: (setting) => {
              setting.addToggle((toggle) => toggle.setValue(plugin.settings.agentMode).onChange(async (value) => {
                await plugin.updateSettings({ agentMode: value });
                await plugin.service.newChat();
                await plugin.service.reconnect();
              }));
            },
          },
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
            desc: "Vault mode only: discover MCP servers from ~/.copilot, not VS Code. ACP manages its own configuration. Turning this off clears the chat and reconnects to stop servers.",
            render: (setting) => {
              setting.addToggle((toggle) => toggle.setValue(plugin.settings.loadUserConfig).onChange(async (value) => {
                await plugin.updateSettings({ loadUserConfig: value });
                if (value) plugin.service.markSessionStale();
                else {
                  await plugin.service.newChat();
                  await plugin.service.reconnect();
                }
              }));
            },
          },
          {
            name: "GitHub cloud connectors (preview)",
            desc: "Vault mode: load your already-connected GitHub cloud connectors into new chats. Requires Use my Copilot configuration, a supported GitHub account, and connector availability. MCP tool calls may share data with connector services and require approval. Changing this reconnects Copilot.",
            render: (setting) => {
              setting.addToggle((toggle) => toggle.setValue(plugin.settings.managedConnectors).onChange(async (value) => {
                await plugin.updateSettings({ managedConnectors: value });
                await plugin.service.reconnect();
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
            desc: "Vault mode includes available Copilot Fusion tiers. Agent mode shows ACP models after opening a chat; ACP may list Auto without identifying Fusion or its tier.",
            render: (setting) => {
              setting.addDropdown((dropdown) => {
                dropdown.addOption("", "Default");
                const { models } = plugin.store.getState();
                const options = models.length || plugin.settings.agentMode ? models : FALLBACK_MODEL_OPTIONS;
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
            desc: "Added to Vault mode chats. ACP does not currently support these instructions.",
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
            desc: "Keeps sanitized diagnostics in memory and shows errors in Obsidian's developer console. Debug also shows other events in the console; Off disables diagnostics.",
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
        name: "Support",
        desc: "Find help, report a problem, or copy diagnostics.",
        render: (setting) => {
          setting.settingEl.addClass("gcv-settings-support");
          this.addActions(setting, {
            docs: "troubleshooting", actions: ["open-docs", "report-bug", "copy-diagnostics"],
          });
        },
      },
    ];
  }

  override hide(): void {
    this.statusGeneration++;
    this.unsubscribeStatus?.();
    this.unsubscribeStatus = undefined;
    super.hide();
  }

  private renderStatus(setting: Setting): void {
    this.unsubscribeStatus?.();
    const generation = ++this.statusGeneration;
    let diagnostic = "";
    let inventory: Pick<ConnectorDiagnostics, "mcpServers" | "cloudServers" | "mcpStatus" | "sessionStatus"> | undefined;
    let checking = false;
    let offerSignIn = false;
    let copyReady = false;
    let checkSequence = 0;
    const render = (state: ReturnType<typeof this.plugin.store.getState>) => {
      setting.setDesc(statusText(state));
      if (diagnostic) setting.descEl.createDiv({ cls: "gcv-connector-status", text: diagnostic });
      renderServerDetails(setting.descEl, inventory?.mcpStatus === "user-config" ? "User-configured MCP servers" : "Configured MCP servers",
        inventory?.mcpServers);
      renderServerDetails(setting.descEl, "Cloud runtime servers", inventory?.cloudServers);
      if (inventory && !inventory.cloudServers) {
        setting.descEl.createDiv({ cls: "gcv-connector-details", text: inventory.sessionStatus === "error"
          ? "Cloud runtime servers: Could not check this chat. Reconnect and try again."
          : "Cloud runtime servers: Send a message in Vault mode, then check again." });
      }
      if (offerSignIn) {
        const sequence = checkSequence;
        renderMcpSignIn(setting.descEl.createDiv(), this.plugin.service,
          () => generation === this.statusGeneration && sequence === checkSequence);
      }
      setting.controlEl.empty();
      const stateIcons = { ready: "check-circle-2", error: "alert-triangle", starting: "loader", idle: "info" };
      const icon = setting.controlEl.createSpan({ cls: state.connection === "starting" ? "gcv-spin" : undefined });
      icon.setAttribute("aria-hidden", "true");
      setIcon(icon, stateIcons[state.connection]);
      if (state.connection === "ready") {
        if (copyReady) setting.addExtraButton((button) => button.setIcon("copy").setTooltip("Copy connection status").onClick(async () => {
          try {
            const ownerWindow = setting.settingEl.ownerDocument.defaultView;
            if (!ownerWindow) throw new Error("Clipboard window unavailable");
            await ownerWindow.navigator.clipboard.writeText(`${statusText({ ...this.plugin.store.getState(), login: undefined })}\n${diagnostic}`);
            new Notice("Copied connection status");
          } catch {
            new Notice("Could not copy connection status. Select the summary and copy it manually.");
          }
        }));
        setting.addButton((button) => button.setButtonText("Check MCP and connectors").onClick(async () => {
          if (checking) return;
          checking = true;
          offerSignIn = false;
          copyReady = false;
          inventory = undefined;
          const sequence = ++checkSequence;
          diagnostic = "Checking MCP and connectors…";
          render(this.plugin.store.getState());
          try {
            const result = await this.plugin.service.connectorDiagnostics();
            if (generation !== this.statusGeneration || sequence !== checkSequence) return;
            diagnostic = connectorDiagnosticsText(result);
            inventory = { mcpServers: result.mcpServers, cloudServers: result.cloudServers,
              mcpStatus: result.mcpStatus, sessionStatus: result.sessionStatus };
            copyReady = true;
            offerSignIn = !!result.sessionMcpToolsAllowed && !result.mcpPolicyBlocked && !!result.mcpServerStates?.["needs-auth"];
          } catch {
            if (generation !== this.statusGeneration || sequence !== checkSequence) return;
            diagnostic = "MCP and connector check failed. Reconnect and try again.";
          } finally {
            if (sequence === checkSequence) checking = false;
          }
          render(this.plugin.store.getState());
        }));
      }
      if (state.connectionError) this.addActions(setting, state.connectionError);
    };
    setting.settingEl.addClass("gcv-settings-status");
    render(this.plugin.store.getState());
    this.unsubscribeStatus = this.plugin.store.subscribe((state, previous) => {
      if (state.connection !== previous.connection) {
        diagnostic = "";
        inventory = undefined;
        offerSignIn = false;
        checking = false;
        copyReady = false;
        checkSequence++;
      }
      if (state.connection !== previous.connection || state.connectionError !== previous.connectionError ||
          state.cliVersion !== previous.cliVersion || state.nodeVersion !== previous.nodeVersion || state.login !== previous.login) render(state);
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
