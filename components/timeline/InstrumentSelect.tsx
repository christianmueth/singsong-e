"use client";

import { useState } from "react";
import type { CustomInstrument } from "@/lib/timeline/custom-instruments";
import { AUTO } from "@/lib/timeline/generate";
import { INSTRUMENT_GROUPS } from "@/lib/timeline/midi";

const DESCRIBE = "__describe";

type Props = {
  value: string;
  onChange: (id: string) => void;
  /** Instruments designed in this project, listed under "Your instruments". */
  customs: readonly CustomInstrument[];
  /** Finds or designs an instrument from a description; resolves to its id. */
  onDescribe: (description: string) => Promise<string>;
  /** Offer "Let the AI choose" (for Generate). */
  allowAuto?: boolean;
  className: string;
  /** Classes for the description box and its buttons, to match the surrounding panel. */
  tone?: "dark" | "panel";
  id?: string;
  label?: string;
};

/** The instrument menu: built-in groups, the project's own instruments, and "Describe your own…". */
export default function InstrumentSelect({ value, onChange, customs, onDescribe, allowAuto, className, tone = "dark", id, label }: Props) {
  const [describing, setDescribing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    const description = text.trim();
    if (!description || busy) return;
    setBusy(true);
    setError("");
    try {
      onChange(await onDescribe(description));
      setDescribing(false);
      setText("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const input = tone === "dark" ? "rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-sm text-white placeholder:text-slate-500" : "rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white placeholder:text-slate-500";
  return (
    <>
      <select
        id={id}
        aria-label={label}
        value={value}
        onChange={(event) => {
          if (event.target.value === DESCRIBE) {
            setDescribing(true);
            setError("");
          } else onChange(event.target.value);
        }}
        className={className}
      >
        {allowAuto && <option value={AUTO}>Let the AI choose</option>}
        {INSTRUMENT_GROUPS.map((group) => (
          <optgroup key={group.category} label={group.category}>
            {group.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </optgroup>
        ))}
        {customs.length > 0 && (
          <optgroup label="Your instruments">
            {customs.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </optgroup>
        )}
        <option value={DESCRIBE}>✎ Describe your own…</option>
      </select>
      {describing && (
        <span className="flex flex-wrap items-center gap-1.5">
          <input
            autoFocus
            value={text}
            maxLength={60}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void submit();
              } else if (event.key === "Escape") setDescribing(false);
            }}
            placeholder="e.g. sitar, kalimba, glassy bell pad"
            aria-label="Describe an instrument"
            className={`${input} w-56`}
          />
          <button type="button" onClick={() => void submit()} disabled={busy || !text.trim()} className="rounded-full bg-teal-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-teal-400 disabled:opacity-50">
            {busy ? "Finding a sound…" : "Find or make it"}
          </button>
          <button type="button" onClick={() => setDescribing(false)} disabled={busy} className="rounded-full px-2 py-1 text-xs text-slate-300 hover:bg-white/10">
            Cancel
          </button>
          {error && <span role="alert" className="text-xs text-red-300">{error}</span>}
        </span>
      )}
    </>
  );
}
