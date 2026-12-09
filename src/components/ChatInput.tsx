import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./Icon";

interface Props {
  busy: boolean;
  disabled?: boolean;
  placeholder: string;
  onSend: (text: string) => Promise<boolean>;
  onStop: () => void;
  footer?: React.ReactNode;
  /** Set to pre-fill the input (e.g. from a suggestion); cleared after use. */
  draft?: { text: string; nonce: number };
}

export function ChatInput({ busy, disabled, placeholder, onSend, onStop, footer, draft }: Props) {
  const [text, setText] = useState("");
  const submitting = useRef(false);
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

  const submit = async () => {
    if (!text.trim() || busy || disabled || submitting.current) return;
    submitting.current = true;
    try {
      if (await onSend(text)) setText((current) => current === text ? "" : current);
    } finally {
      submitting.current = false;
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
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
          <button className="gcv-send" onClick={() => void submit()} disabled={!text.trim() || disabled} aria-label="Send">
            <Icon name="arrow-up" />
          </button>
        )}
      </div>
    </div>
  );
}
