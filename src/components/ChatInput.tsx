import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./Icon";

interface Props {
  busy: boolean;
  disabled?: boolean;
  placeholder: string;
  onSend: (text: string) => void;
  onStop: () => void;
  footer?: React.ReactNode;
  /** Set to pre-fill the input (e.g. from a suggestion); cleared after use. */
  draft?: { text: string; nonce: number };
}

export function ChatInput({ busy, disabled, placeholder, onSend, onStop, footer, draft }: Props) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (draft) {
      setText(draft.text);
      ref.current?.focus();
    }
  }, [draft]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.setCssProps({ "--gcv-composer-height": "auto" });
    el.setCssProps({ "--gcv-composer-height": `${Math.min(el.scrollHeight, 240)}px` });
  }, [text]);

  const submit = () => {
    if (!text.trim() || busy || disabled) return;
    onSend(text);
    setText("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="gcv-composer">
      <textarea
        ref={ref}
        className="gcv-composer__input"
        rows={1}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        aria-label="Message Copilot"
      />
      <div className="gcv-composer__bar">
        <div className="gcv-composer__controls">{footer}</div>
        {busy ? (
          <button className="gcv-send gcv-send--stop" onClick={onStop} aria-label="Stop">
            <Icon name="square" />
          </button>
        ) : (
          <button className="gcv-send" onClick={submit} disabled={!text.trim() || disabled} aria-label="Send">
            <Icon name="arrow-up" />
          </button>
        )}
      </div>
    </div>
  );
}
