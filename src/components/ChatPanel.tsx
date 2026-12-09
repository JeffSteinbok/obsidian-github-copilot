import { setTooltip } from "obsidian";
import { useEffect, useRef, useState } from "react";
import { ChatInput } from "./ChatInput";
import { COPILOT_ICON } from "../icons";
import { ErrorCallout } from "./ErrorCallout";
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
  const { app, service, updateSettings, openSettings } = usePlugin();
  const connection = useChat((s) => s.connection);
  const connectionError = useChat((s) => s.connectionError);
  const stalled = useChat((s) => s.stalled);
  const messages = useChat((s) => s.messages);
  const busy = useChat((s) => s.busy);
  const permission = useChat((s) => s.permission);
  const models = useChat((s) => s.models);
  const model = useChat((s) => s.model);
  const login = useChat((s) => s.login);

  const [includeNote, setIncludeNote] = useState(true);
  const modelTrigger = useRef<HTMLButtonElement>(null);
  const switchModel = () => {
    modelTrigger.current?.focus();
    modelTrigger.current?.click();
  };
  const noteChip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (noteChip.current) {
      setTooltip(
        noteChip.current,
        includeNote
          ? "Current note context is on. Copilot gets the note path, not its contents. Click to turn off."
          : "Current note context is off. Click to let Copilot know which note is open.",
        { placement: "top" },
      );
    }
  }, [includeNote]);
  const [activeNote, setActiveNote] = useState(() => app.workspace.getActiveFile()?.basename);
  useEffect(() => {
    const ref = app.workspace.on("file-open", (file) => setActiveNote(file?.basename));
    return () => app.workspace.offref(ref);
  }, [app]);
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
    return service.send(text, { includeActiveNote: includeNote });
  };

  const changeModel = (value: string) => {
    void updateSettings({ model: value }).then(() => service.setModel(value));
  };

  const empty = messages.length === 0;
  const connected = connection === "ready";
  const canSend = connected || connectionError?.kind === "cli-exited";

  return (
    <div className="gcv-panel">
      <header className="gcv-header">
        <div className="gcv-header__title">
          <Icon name={COPILOT_ICON} />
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
      {connection === "error" && connectionError && (
        <ErrorCallout error={connectionError} className="gcv-banner gcv-banner--error" />
      )}

      <div className="gcv-messages" ref={scroller} onScroll={onScroll}>
        {empty ? (
          <div className="gcv-welcome">
            <div className="gcv-welcome__logo">
              <Icon name={COPILOT_ICON} />
            </div>
            <h3>How can I help with your vault?</h3>
            <p>
              Copilot can read, create and edit notes. Manage edit approvals in Settings.
            </p>
            <div className="gcv-suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s.text} className="gcv-suggestion" disabled={!canSend} onClick={() => setDraft({ text: s.text, nonce: Date.now() })}>
                  <Icon name={s.icon} />
                  <span>{s.text.trim()}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => <MessageBubble key={m.id} message={m} switchModel={switchModel} />)
        )}
        {stalled && <ErrorCallout error={stalled} notice className="gcv-msg gcv-msg--notice" />}
        {permission && <PermissionPrompt prompt={permission} onDecide={(d) => service.resolvePermission(permission.id, d)} />}
      </div>

      <ChatInput
        busy={busy}
        disabled={!canSend}
        draft={draft}
        placeholder={canSend ? "Ask Copilot anything about your vault…" : "Copilot is not connected yet"}
        onSend={send}
        onStop={() => void service.stop()}
        footer={
          <>
            <ModelPicker triggerRef={modelTrigger} options={models} value={model} disabled={!connected} onChange={changeModel} />
            <button
              ref={noteChip}
              className={`gcv-chip gcv-chip--toggle ${includeNote ? "is-on" : ""}`}
              aria-pressed={includeNote}
              onClick={() => setIncludeNote((v) => !v)}
            >
              <Icon name={includeNote ? "file-text" : "file-x"} />
              <span className="gcv-chip__text">{activeNote ?? "No note open"}</span>
            </button>
          </>
        }
      />
    </div>
  );
}
