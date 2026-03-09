import { useState } from "react";

interface InstructionBoxProps {
  disabled?: boolean;
  onSend: (text: string) => void;
}

export function InstructionBox({ disabled = false, onSend }: InstructionBoxProps) {
  const [value, setValue] = useState("");

  return (
    <section className="card">
      <div className="label">Instruction</div>
      <textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={4}
        disabled={disabled}
        placeholder={disabled ? "Connect to a relay session to send instructions..." : "Send a follow-up instruction..."}
      />
      <div className="actions">
        <button
          disabled={disabled}
          onClick={() => {
            const text = value.trim();
            if (!text) return;
            onSend(text);
            setValue("");
          }}
        >
          Send
        </button>
      </div>
    </section>
  );
}
