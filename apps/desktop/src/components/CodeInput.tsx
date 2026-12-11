import { useRef, useState } from "react";
import { Input } from "@/components/ui/input";

const LEN = 6;
const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

interface Props {
  onChange: (code: string) => void;
}

/** Six single-character boxes shown XXX – XXX. Typing and pasting fill forward
 * and move focus; Backspace in an empty box steps back. */
export default function CodeInput({ onChange }: Props) {
  const [chars, setChars] = useState<string[]>(() => Array(LEN).fill(""));
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const commit = (next: string[]) => {
    setChars(next);
    onChange(next.join(""));
  };

  const onInput = (i: number, raw: string) => {
    const text = clean(raw);
    const next = [...chars];
    if (text === "") {
      next[i] = "";
      commit(next);
      return;
    }
    let last = i;
    for (const ch of text) {
      if (last >= LEN) break;
      next[last] = ch;
      last += 1;
    }
    commit(next);
    refs.current[Math.min(last, LEN - 1)]?.focus();
  };

  const onKeyDown = (i: number, key: string) => {
    if (key === "Backspace" && chars[i] === "" && i > 0) {
      const next = [...chars];
      next[i - 1] = "";
      commit(next);
      refs.current[i - 1]?.focus();
    }
  };

  return (
    <div className="flex items-center gap-2">
      {chars.map((ch, i) => (
        <span key={i} className="flex items-center gap-2">
          {i === 3 && <span aria-hidden>–</span>}
          <Input
            ref={(el) => {
              refs.current[i] = el;
            }}
            aria-label={`Code character ${i + 1}`}
            className="size-10 px-0 text-center font-mono text-lg uppercase"
            autoComplete="off"
            value={ch}
            onChange={(e) => onInput(i, e.target.value)}
            onKeyDown={(e) => onKeyDown(i, e.key)}
            onFocus={(e) => e.target.select()}
          />
        </span>
      ))}
    </div>
  );
}
