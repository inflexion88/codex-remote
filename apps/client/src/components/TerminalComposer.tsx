import { useState, type FormEvent, type KeyboardEvent } from "react";

interface TerminalComposerProps {
  disabled?: boolean;
  onSendText: (text: string) => void;
  onSendControl: (text: string) => void;
  onSubmitted?: () => void;
}

const CONTROL_KEYS = [
  { label: "Esc", value: "\u001b" },
  { label: "Tab", value: "\t" },
  { label: "Ctrl+C", value: "\u0003" },
  { label: "Ctrl+D", value: "\u0004" },
  { label: "Up", value: "\u001b[A" },
  { label: "Down", value: "\u001b[B" },
  { label: "Left", value: "\u001b[D" },
  { label: "Right", value: "\u001b[C" },
  { label: "Backspace", value: "\u007f" },
  { label: "Enter", value: "\r" },
];

export function TerminalComposer({
  disabled = false,
  onSendText,
  onSendControl,
  onSubmitted,
}: TerminalComposerProps) {
  const [value, setValue] = useState("");

  const submit = () => {
    const nextValue = value.trimEnd();
    if (!nextValue) return;
    onSendText(nextValue);
    setValue("");
    onSubmitted?.();
  };

  return (
    <section className="keyboard-bridge">
      <form
        className="bridge-input-row"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          if (disabled) return;
          submit();
        }}
      >
        <textarea
          value={value}
          rows={1}
          disabled={disabled}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
            if (disabled) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={disabled ? "Read-only terminal" : "Paste or type terminal input"}
        />
        <button
          className="primary-button"
          disabled={disabled || !value}
          onClick={() => {
            if (disabled) return;
            submit();
          }}
          type="button"
        >
          Send
        </button>
      </form>
      <div className="bridge-key-row">
        {CONTROL_KEYS.map((key) => (
          <button
            key={key.label}
            className="chrome-button"
            disabled={disabled}
            onClick={() => onSendControl(key.value)}
            type="button"
          >
            {key.label}
          </button>
        ))}
      </div>
    </section>
  );
}
