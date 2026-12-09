import { release } from "node:os";
import { apiVersion, Notice } from "obsidian";
import { bugReportUrl, diagnosticText } from "../services/bugReport";
import { docsUrl } from "../services/docs";
import type { CopilotService } from "../services/CopilotService";
import type { CopilotError, ErrorAction } from "../services/errors";
import type { ChatState } from "../store/chatStore";
import { useChat, usePlugin } from "./context";
import { Icon } from "./Icon";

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
        await navigator.clipboard.writeText(diagnosticText(diagnostics));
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

export function ErrorCallout({ error, message = error.message, switchModel, className, notice = false, messageId }: {
  error: CopilotError;
  message?: string;
  switchModel?: () => void;
  className?: string;
  notice?: boolean;
  messageId?: string;
}) {
  const { service, openSettings, pluginVersion } = usePlugin();
  const cliVersion = useChat((state) => state.cliVersion);
  const nodeVersion = useChat((state) => state.nodeVersion);
  const retryMessageId = useChat((state) => state.retryMessageId === messageId ? messageId : undefined);
  return (
    <div className={`gcv-error-callout ${className ?? ""}`} role={notice ? "status" : "alert"}>
      <div className="gcv-error-callout__message">
        <Icon name={notice ? "info" : "alert-triangle"} />
        <span>{message}</span>
      </div>
      <div className="gcv-error-callout__actions">
        {errorActions(error, { service, openSettings, switchModel, retryMessageId, pluginVersion, state: { cliVersion, nodeVersion } })
          .map(({ action, label, target }) => typeof target === "string"
            ? <a key={action} href={target} className="external-link" target="_blank" rel="noopener noreferrer">{label}</a>
            : <button key={action} type="button" onClick={() => void target()}>{label}</button>)}
      </div>
    </div>
  );
}
