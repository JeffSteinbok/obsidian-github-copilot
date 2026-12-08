import { useEffect, useRef, useState } from "react";
import type { ChatMode } from "../types/settings";
import { ChatInput } from "./ChatInput";
import { COPILOT_ICON } from "../icons";
import { Icon } from "./Icon";
import { MessageBubble } from "./MessageBubble";
import { ModelPicker } from "./ModelPicker";
import { PermissionPrompt } from "./PermissionPrompt";
import { useChat, usePlugin } from "./context";

const SUGGESTIONS = [
  { icon: "file-text", text: "Summarize the note I have open" },
  { icon: "search", text: "Find my notes about " },
  { icon: "list-checks", text: "List the open action items in this note" },
  { icon: "link", text: "Suggest related notes I should link from this one" },
];

export function ChatPanel() {
  const { service, updateSettings, openSettings } = usePlugin();
  const connection = useChat((s) => s.connection);
  const connectionError = useChat((s) => s.connectionError);
  const messages = useChat((s) => s.messages);
  const busy = useChat((s) => s.busy);
  const permission = useChat((s) => s.permission);
  const models = useChat((s) => s.models);
  const model = useChat((s) => s.model);
  const mode = useChat((s) => s.mode);
  const login = useChat((s) => s.login);

  const [includeNote, setIncludeNote] = useState(true);
  const [draft, setDraft] = useState<{ text: string; nonce: number }>();
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [messages, permission]);

  const onScroll = () => {
    const el = scroller.current;
    if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  };

  const send = (text: string) => {
    pinned.current = true;
    void service.send(text, { includeActiveNote: includeNote });
  };

  const changeMode = (next: ChatMode) => {
    if (next === mode) return;
    service.store.setState({ mode: next });
    void updateSettings({ mode: next });
    service.markSessionStale();
  };

  const changeModel = (value: string) => {
    void service.setModel(value);
    void updateSettings({ model: value });
  };

  const empty = messages.length === 0;

  return (
    <div className="gcv-panel">
      <header className="gcv-header">
        <div className="gcv-header__title">
          <Icon name="github" />
          <span>Copilot</span>
          <span className={`gcv-dot gcv-dot--${connection}`} title={connection === "ready" ? `Connected${login ? ` as ${login}` : ""}` : connection} />
        </div>
        <div className="gcv-header__actions">
          <button className="clickable-icon" aria-label="New chat" onClick={() => void service.newChat()} disabled={empty && !busy}>
            <Icon name="square-pen" />
          </button>
          <button className="clickable-icon" aria-label="Settings" onClick={openSettings}>
            <Icon name="settings" />
          </button>
        </div>
      </header>

      {connection === "starting" && (
        <div className="gcv-banner">
          <Icon name="loader" className="gcv-spin" /> Starting Copilot…
        </div>
      )}
      {connection === "error" && (
        <div className="gcv-banner gcv-banner--error">
          <Icon name="alert-triangle" />
          <span className="gcv-banner__text">{connectionError}</span>
          <button onClick={() => void service.reconnect()}>Retry</button>
        </div>
      )}

      <div className="gcv-messages" ref={scroller} onScroll={onScroll}>
        {empty ? (
          <div className="gcv-welcome">
            <div className="gcv-welcome__logo">
              <Icon name={COPILOT_ICON} />
            </div>
            <h3>How can I help with your vault?</h3>
            <p>
              {mode === "ask" ? "Ask mode: Copilot can read and search your notes." : "Agent mode: Copilot can read, create and edit notes — you approve every change."}
            </p>
            <div className="gcv-suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s.text} className="gcv-suggestion" onClick={() => setDraft({ text: s.text, nonce: Date.now() })}>
                  <Icon name={s.icon} />
                  <span>{s.text.trim()}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => <MessageBubble key={m.id} message={m} />)
        )}
        {permission && <PermissionPrompt prompt={permission} onDecide={(d) => service.resolvePermission(permission.id, d)} />}
      </div>

      <ChatInput
        busy={busy}
        disabled={connection === "error"}
        draft={draft}
        placeholder={mode === "ask" ? "Ask about your notes…" : "Ask Copilot to do something in your vault…"}
        onSend={send}
        onStop={() => void service.stop()}
        footer={
          <>
            <div className="gcv-segmented" role="radiogroup" aria-label="Mode">
              {(["ask", "agent"] as const).map((m) => (
                <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "is-active" : ""} onClick={() => changeMode(m)}>
                  {m === "ask" ? "Ask" : "Agent"}
                </button>
              ))}
            </div>
            <ModelPicker options={models} value={model} disabled={connection !== "ready"} onChange={changeModel} />
            <button
              className={`gcv-chip gcv-chip--toggle ${includeNote ? "is-on" : ""}`}
              aria-pressed={includeNote}
              title="Tell Copilot which note you have open"
              onClick={() => setIncludeNote((v) => !v)}
            >
              <Icon name="file-text" />
              <span className="gcv-chip__text">Current note</span>
            </button>
          </>
        }
      />
    </div>
  );
}
