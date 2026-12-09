import { release } from "node:os";
import { apiVersion, Component, Notice } from "obsidian";
import { bugReportUrl, diagnosticText } from "../services/bugReport";
import { docsUrl } from "../services/docs";
import type { CopilotService } from "../services/CopilotService";
import type { CopilotError, ErrorAction } from "../services/errors";
import type { ChatState } from "../store/chatStore";
import type { PluginContextValue } from "./context";
import { createIcon } from "./Icon";

const labels: Record<ErrorAction, string> = {
  "open-settings": "Open settings",
  "open-docs": "Open docs",
  reconnect: "Reconnect",
  retry: "Retry",
  "switch-model": "Switch model",
  "open-url": "Open account",
  "report-bug": "Report a bug",
  "copy-diagnostics": "Copy diagnostics",
  stop: "Stop",
  "new-chat": "New chat",
};

interface ActionContext {
  service: CopilotService;
  getWindow: () => Window | null;
  state: Pick<ChatState, "cliVersion" | "nodeVersion">;
  pluginVersion: string;
  openSettings?: () => void;
  switchModel?: () => void;
  retryMessageId?: string;
}

export function errorActions(error: Pick<CopilotError, "actions" | "docs" | "url"> & Partial<Pick<CopilotError, "kind">>,
  context: ActionContext) {
  const { service, openSettings, switchModel } = context;
  const diagnostics = {
    pluginVersion: context.pluginVersion,
    obsidianVersion: apiVersion,
    platform: process.platform,
    osVersion: release(),
    cliVersion: context.state.cliVersion,
    nodeVersion: context.state.nodeVersion,
    kind: error.kind,
  };
  const actions: Record<ErrorAction, (() => void | Promise<void>) | string | undefined> = {
    "open-settings": openSettings,
    "open-docs": docsUrl(error.docs),
    reconnect: () => service.reconnect(),
    retry: context.retryMessageId ? () => service.retry(context.retryMessageId) : undefined,
    "switch-model": switchModel,
    "open-url": error.url,
    "report-bug": bugReportUrl(diagnostics),
    "copy-diagnostics": async () => {
      try {
        const ownerWindow = context.getWindow();
        if (!ownerWindow) throw new Error("Clipboard window unavailable");
        await ownerWindow.navigator.clipboard.writeText(diagnosticText(diagnostics));
        new Notice("Copied Copilot diagnostics");
      } catch {
        new Notice("Could not copy Copilot diagnostics");
      }
    },
    stop: () => service.stop(),
    "new-chat": () => service.newChat(),
  };
  return error.actions.flatMap((action) => {
    const target = actions[action];
    const label = action === "open-url" && error.kind === "quota-exhausted" ? "Open billing" : labels[action];
    return target ? [{ action, label, target }] : [];
  });
}

interface CalloutOptions {
  error: CopilotError;
  message?: string;
  switchModel?: () => void;
  className?: string;
  notice?: boolean;
  messageId?: string;
}

export class ErrorCallout extends Component {
  readonly el: HTMLDivElement;
  private readonly actions: HTMLDivElement;
  private callbacks = new Map<string, () => void | Promise<void>>();

  constructor(parent: HTMLElement, private readonly context: PluginContextValue, private readonly options: CalloutOptions) {
    super();
    const { error, message = error.message, className = "", notice = false } = options;
    this.el = parent.createDiv({ cls: `gcv-error-callout ${className}`, attr: { role: notice ? "status" : "alert" } });
    const row = this.el.createDiv({ cls: "gcv-error-callout__message" });
    createIcon(row, notice ? "info" : "alert-triangle");
    row.createSpan({ text: message });
    this.actions = this.el.createDiv({ cls: "gcv-error-callout__actions" });
    this.registerDomEvent(this.actions, "click", (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>("button[data-action]");
      if (button?.dataset.action) void this.callbacks.get(button.dataset.action)?.();
    });
  }

  onload(): void {
    const { store } = this.context;
    this.renderActions(store.getState());
    this.register(store.subscribe((state, previous) => {
      const { messageId } = this.options;
      if (state.cliVersion !== previous.cliVersion || state.nodeVersion !== previous.nodeVersion
        || (state.retryMessageId === messageId) !== (previous.retryMessageId === messageId)) {
        this.renderActions(state);
      }
    }));
  }

  private renderActions(state: ChatState): void {
    const { error, messageId, switchModel } = this.options;
    const { service, openSettings, pluginVersion } = this.context;
    const actions = errorActions(error, {
      service, openSettings, switchModel, pluginVersion, state,
      getWindow: () => this.el.ownerDocument.defaultView,
      retryMessageId: state.retryMessageId === messageId ? messageId : undefined,
    });
    this.actions.empty();
    this.callbacks.clear();
    for (const { action, label, target } of actions) {
      if (typeof target === "string") {
        this.actions.createEl("a", { text: label, href: target, cls: "external-link", attr: { target: "_blank", rel: "noopener noreferrer" } });
      } else {
        this.callbacks.set(action, target);
        this.actions.createEl("button", { text: label, type: "button", attr: { "data-action": action } });
      }
    }
  }
}
