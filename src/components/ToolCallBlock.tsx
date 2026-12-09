import type { ToolCall } from "../store/chatStore";
import { ErrorCallout } from "./ErrorCallout";
import { Icon } from "./Icon";

const FRIENDLY: Record<string, string> = {
  vault_search: "Searched vault",
  vault_read_note: "Read note",
  vault_list: "Listed folder",
  vault_active_note: "Read active note",
  vault_create_note: "Created note",
  vault_edit_note: "Edited note",
  vault_append_note: "Appended to note",
  view: "Viewed file",
  grep: "Searched files",
  glob: "Found files",
  bash: "Ran command",
  edit: "Edited file",
  create: "Created file",
  web_fetch: "Fetched URL",
};

export function toolSummary(call: ToolCall): string {
  const args = (call.args ?? {}) as Record<string, unknown>;
  const target = [args.path, args.query, args.folder, args.url, args.command, args.pattern].find((v) => typeof v === "string");
  const label = FRIENDLY[call.name] ?? call.name.replace(/[_-]+/g, " ");
  return target ? `${label} · ${target.length > 60 ? `${target.slice(0, 57)}…` : target}` : label;
}

export function ToolCallBlock({ call }: { call: ToolCall }) {
  const icon = call.status === "running" ? "loader" : call.status === "failed" ? "x-circle" : "check-circle-2";
  const args = call.args && Object.keys(call.args).length ? JSON.stringify(call.args, null, 2) : undefined;
  return (
    <details className={`gcv-tool gcv-tool--${call.status}`}>
      <summary>
        <Icon name={icon} className={call.status === "running" ? "gcv-spin" : undefined} />
        <span className="gcv-tool__label">{toolSummary(call)}</span>
      </summary>
      {args && <pre className="gcv-tool__pre">{args}</pre>}
      {call.error && <ErrorCallout error={call.error} notice />}
      {call.result && <pre className="gcv-tool__pre gcv-tool__result">{call.result}</pre>}
    </details>
  );
}
