import { Notice } from "obsidian";
import type { ChatMessage } from "../store/chatStore";
import { ErrorCallout } from "./ErrorCallout";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { ThinkingIndicator } from "./ThinkingIndicator";
import { ToolCallBlock } from "./ToolCallBlock";
import { usePlugin } from "./context";

export function MessageBubble({ message, switchModel }: { message: ChatMessage; switchModel?: () => void }) {
  const { app } = usePlugin();

  if (message.role === "user") {
    return <div className="gcv-msg gcv-msg--user">{message.content}</div>;
  }
  if (message.role === "error" || message.role === "notice") {
    if (message.error) return <ErrorCallout error={message.error} message={message.content} messageId={message.id} switchModel={switchModel}
      className={`gcv-msg gcv-msg--${message.role}`} notice={message.role === "notice"} />;
    return (
      <div className={`gcv-msg gcv-msg--${message.role}`}>
        <Icon name={message.role === "error" ? "alert-triangle" : "info"} />
        <span>{message.content}</span>
      </div>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      new Notice("Copied response");
    } catch {
      new Notice("Could not copy the response. Select the text and copy it manually.");
    }
  };
  const insert = () => {
    const editor = app.workspace.activeEditor?.editor;
    if (!editor) return new Notice("Open a note to insert into");
    editor.replaceSelection(message.content);
    new Notice("Inserted into note");
  };

  return (
    <div className="gcv-msg gcv-msg--assistant">
      {message.reasoning && (
        <details className="gcv-reasoning">
          <summary>
            <Icon name="brain" /> Reasoning
          </summary>
          <div className="gcv-reasoning__body">{message.reasoning}</div>
        </details>
      )}
      {message.toolCalls.length > 0 && (
        <div className="gcv-tools">
          {message.toolCalls.map((t) => (
            <ToolCallBlock key={t.id} call={t} />
          ))}
        </div>
      )}
      {message.content && <Markdown content={message.content} streaming={message.streaming} />}
      {message.incomplete && <span className="gcv-msg__model">Incomplete</span>}
      {message.streaming && <ThinkingIndicator status={message.status ?? "Working…"} />}
      {!message.streaming && message.content && (
        <div className="gcv-msg__actions">
          {message.model && <span className="gcv-msg__model">{message.model}</span>}
          <button className="clickable-icon" aria-label="Copy" onClick={() => void copy()}>
            <Icon name="copy" />
          </button>
          <button className="clickable-icon" aria-label="Insert into note" onClick={insert}>
            <Icon name="file-input" />
          </button>
        </div>
      )}
    </div>
  );
}
