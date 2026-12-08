import type { PermissionPrompt as Prompt } from "../store/chatStore";
import { Icon } from "./Icon";

export function PermissionPrompt({ prompt, onDecide }: { prompt: Prompt; onDecide: (d: "once" | "session" | "deny") => void }) {
  return (
    <div className="gcv-permission" role="alertdialog" aria-label="Permission request">
      <div className="gcv-permission__head">
        <Icon name="shield-alert" />
        <span>Copilot wants to: {prompt.title}</span>
      </div>
      {prompt.detail && <pre className="gcv-permission__detail">{prompt.detail}</pre>}
      <div className="gcv-permission__actions">
        <button className="mod-cta" onClick={() => onDecide("once")}>
          Allow
        </button>
        {prompt.sessionKey && <button onClick={() => onDecide("session")}>Allow for this chat</button>}
        <button className="mod-warning" onClick={() => onDecide("deny")}>
          Deny
        </button>
      </div>
    </div>
  );
}
