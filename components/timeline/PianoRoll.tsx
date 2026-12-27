"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { addNote, INSTRUMENT_GROUPS, isBlackKey, isDrumKit, removeNote, replaceNote, rowLabel, rowsFor, snapDown, snapRound } from "@/lib/timeline/midi";
import type { Clip, InstrumentId, MidiData, Note } from "@/lib/timeline/model";

const ROW_H = 16;
const GRIDS = [
  { value: 1, label: "1 beat" },
  { value: 0.5, label: "1/8" },
  { value: 0.25, label: "1/16" },
  { value: 1 / 3, label: "Triplets" },
];

type Drag = { kind: "move" | "resize" | "draw"; index: number; x: number; y: number; original: Note; midi: MidiData };

type Props = {
  clip: Clip & { midi: MidiData };
  tempo: number;
  beatsPerBar: number;
  color: string;
  /** The playhead, in timeline seconds. */
  getPosition: () => number;
  /** `final` is false while dragging and true when an edit is finished (one undo step per edit). */
  onChange: (midi: MidiData, final: boolean) => void;
  onAudition: (instrument: InstrumentId, pitch: number, velocity: number) => void;
  onClose: () => void;
};

/**
 * Edits a MIDI clip's notes: click to add, drag to move, drag the right edge to lengthen,
 * double-click or right-click to delete. Arrow keys move the selected note.
 */
export default function PianoRoll({ clip, tempo, beatsPerBar, color, getPosition, onChange, onAudition, onClose }: Props) {
  const { midi } = clip;
  const drums = isDrumKit(midi.instrument);
  const rows = useMemo(() => rowsFor(midi.instrument), [midi.instrument]);
  const [grid, setGrid] = useState(0.25);
  const [beatW, setBeatW] = useState(56);
  const [selected, setSelected] = useState<number | null>(null);
  const [lastLength, setLastLength] = useState(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const keyW = drums ? 92 : 52;

  const beat = 60 / tempo;
  const clipStartBeat = clip.offset / beat;
  const clipEndBeat = (clip.offset + clip.duration) / beat;
  const lastNoteEnd = midi.notes.reduce((max, note) => Math.max(max, note.start + note.length), 0);
  const totalBeats = Math.ceil(Math.max(clipEndBeat, lastNoteEnd) / beatsPerBar + 1) * beatsPerBar;
  const width = totalBeats * beatW;
  const height = rows.length * ROW_H;
  const rowOf = (pitch: number) => rows.indexOf(pitch);

  // The panel opens below the tracks, often off-screen: bring it into view when a clip opens.
  const clipId = clip.id;
  useEffect(() => {
    sectionRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [clipId]);

  // Start scrolled to the notes, or to middle C.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const pitches = midi.notes.map((note) => note.pitch).sort((a, b) => a - b);
    const focus = pitches.length ? pitches[Math.floor(pitches.length / 2)] : drums ? 38 : 60;
    const row = Math.max(0, rowOf(focus));
    scroller.scrollTop = Math.max(0, row * ROW_H - scroller.clientHeight / 2);
    scroller.scrollLeft = Math.max(0, clipStartBeat * beatW - 20);
    setSelected(null);
    // Only when a different clip or instrument opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipId, midi.instrument]);

  // The playhead follows playback without re-rendering.
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const local = (getPosition() - clip.start + clip.offset) / beat;
      const line = playheadRef.current;
      if (line) {
        const visible = local >= clipStartBeat && local <= clipEndBeat;
        line.style.opacity = visible ? "1" : "0";
        line.style.transform = `translateX(${local * beatW}px)`;
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [getPosition, clip.start, clip.offset, beat, beatW, clipStartBeat, clipEndBeat]);

  const pointAt = (clientX: number, clientY: number) => {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) return { beat: 0, row: 0 };
    return { beat: Math.max(0, (clientX - rect.left) / beatW), row: Math.min(rows.length - 1, Math.max(0, Math.floor((clientY - rect.top) / ROW_H))) };
  };

  const startDrag = (event: ReactPointerEvent, drag: Drag) => {
    event.preventDefault();
    event.stopPropagation();
    gridRef.current?.focus({ preventScroll: true });
    dragRef.current = drag;
    let lastPitch = drag.original.pitch;
    let lastMidi = drag.midi;
    const onMove = (move: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;
      const dBeats = (move.clientX - current.x) / beatW;
      const o = current.original;
      let note = o;
      if (current.kind === "move") {
        const dRows = Math.round((move.clientY - current.y) / ROW_H);
        const row = Math.min(rows.length - 1, Math.max(0, rowOf(o.pitch) + dRows));
        note = { ...o, start: Math.max(0, o.start + snapRound(dBeats, grid)), pitch: rows[row] };
      } else {
        note = { ...o, length: Math.max(grid, snapRound(o.length + dBeats, grid)) };
      }
      if (note.pitch !== lastPitch) {
        lastPitch = note.pitch;
        onAudition(midi.instrument, note.pitch, note.velocity);
      }
      lastMidi = replaceNote(current.midi, current.index, note);
      onChange(lastMidi, false);
    };
    const onUp = (up: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const current = dragRef.current;
      dragRef.current = null;
      if (!current) return;
      onMove(up);
      const finished = lastMidi;
      const note = finished.notes[current.index];
      if (note && current.kind !== "move") setLastLength(note.length);
      onChange(finished, true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onGridDown = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    const { beat: at, row } = pointAt(event.clientX, event.clientY);
    const note: Note = { pitch: rows[row], start: snapDown(at, grid), length: drums ? grid : Math.max(grid, lastLength), velocity: 100 };
    const next = addNote(midi, note);
    const index = next.notes.length - 1;
    setSelected(index);
    onAudition(midi.instrument, note.pitch, note.velocity);
    onChange(next, false);
    startDrag(event, { kind: "draw", index, x: event.clientX, y: event.clientY, original: note, midi: next });
  };

  const remove = (index: number) => {
    setSelected(null);
    onChange(removeNote(midi, index), true);
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Delete here never reaches the timeline, where it would delete the whole clip.
    if ((event.key === "Delete" || event.key === "Backspace") && (selected === null || !midi.notes[selected])) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (selected === null || !midi.notes[selected]) return;
    const note = midi.notes[selected];
    let next: Note | null = null;
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      remove(selected);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const row = Math.min(rows.length - 1, Math.max(0, rowOf(note.pitch) + (event.key === "ArrowUp" ? -1 : 1) * (event.shiftKey && !drums ? 12 : 1)));
      next = { ...note, pitch: rows[row] };
      onAudition(midi.instrument, next.pitch, next.velocity);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      next = { ...note, start: Math.max(0, note.start + (event.key === "ArrowLeft" ? -grid : grid)) };
    }
    if (next) {
      event.preventDefault();
      event.stopPropagation();
      onChange(replaceNote(midi, selected, next), true);
    }
  };

  const barW = beatsPerBar * beatW;
  const hidden = midi.notes.filter((note) => rowOf(note.pitch) < 0).length;
  return (
    <section ref={sectionRef} className="border-t border-white/10 bg-black/30" aria-label={`Notes in ${clip.name}`}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 sm:px-4">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
        <h2 className="font-display text-base font-semibold text-white">{clip.name}</h2>
        <label className="ml-2 flex items-center gap-1.5 text-xs text-slate-300">
          Instrument
          <select
            value={midi.instrument}
            onChange={(event) => {
              const instrument = event.target.value as InstrumentId;
              onChange({ ...midi, instrument }, true);
              // Play a sample so the new sound is heard straight away.
              onAudition(instrument, isDrumKit(instrument) ? 38 : 60, 100);
            }}
            className="rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-sm text-white"
          >
            {INSTRUMENT_GROUPS.map((group) => (
              <optgroup key={group.category} label={group.category}>
                {group.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-slate-300">
          Grid
          <select value={grid} onChange={(event) => setGrid(Number(event.target.value))} className="rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-sm text-white">
            {GRIDS.map((item) => (
              <option key={item.label} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-slate-300" title="Zoom">
          Zoom
          <input type="range" min={24} max={160} value={beatW} onChange={(event) => setBeatW(Number(event.target.value))} className="w-20" />
        </label>
        <span className="hidden text-xs text-slate-400 lg:inline">Click to add a note · drag to move · drag its right edge to lengthen · double-click to delete</span>
        <button type="button" onClick={onClose} className="ml-auto rounded-full border border-white/15 bg-white/5 px-3 py-1 text-sm text-white hover:bg-white/10">
          Close
        </button>
      </div>
      {hidden > 0 ? (
        <p className="flex flex-wrap items-center gap-2 border-t border-white/10 bg-amber-300/10 px-3 py-1.5 text-xs text-amber-100 sm:px-4" role="status">
          {hidden} note{hidden === 1 ? " doesn't" : "s don't"} match a drum, so {hidden === 1 ? "it's" : "they're"} hidden and silent. Switch the instrument back to hear {hidden === 1 ? "it" : "them"}, or
          <button type="button" onClick={() => onChange({ ...midi, notes: midi.notes.filter((note) => rowOf(note.pitch) >= 0) }, true)} className="rounded-full border border-amber-200/40 px-2 py-0.5 text-amber-50 hover:bg-amber-200/10">
            Remove {hidden === 1 ? "it" : "them"}
          </button>
        </p>
      ) : null}
      <div ref={scrollRef} className="relative max-h-[340px] overflow-auto border-t border-white/10">
        <div className="flex" style={{ width: keyW + width }}>
          {/* Keys */}
          <div className="sticky left-0 z-20 shrink-0 border-r border-white/10 bg-[#06140b]" style={{ width: keyW, height }}>
            {rows.map((pitch) => (
              <button
                key={pitch}
                type="button"
                tabIndex={-1}
                onPointerDown={() => onAudition(midi.instrument, pitch, 100)}
                className={`block w-full truncate border-b border-black/40 pr-1.5 text-right text-[10px] leading-none ${drums ? "bg-white/5 text-slate-200" : isBlackKey(pitch) ? "bg-black text-slate-500" : "bg-slate-200 text-slate-600"} ${!drums && pitch % 12 === 0 ? "font-semibold text-slate-900" : ""}`}
                style={{ height: ROW_H }}
              >
                {drums || pitch % 12 === 0 ? rowLabel(midi.instrument, pitch) : ""}
              </button>
            ))}
          </div>
          {/* Notes */}
          <div
            ref={gridRef}
            tabIndex={0}
            role="grid"
            aria-label="Note grid. Click to add a note; arrow keys move the selected note; Delete removes it."
            onPointerDown={onGridDown}
            onKeyDown={onKeyDown}
            onContextMenu={(event) => event.preventDefault()}
            className="relative cursor-crosshair outline-none focus-visible:ring-1 focus-visible:ring-teal-300/50"
            style={{ width, height }}
          >
            {rows.map((pitch, row) => (
              <div key={pitch} className={`pointer-events-none absolute inset-x-0 border-b border-white/[0.04] ${!drums && isBlackKey(pitch) ? "bg-black/30" : ""}`} style={{ top: row * ROW_H, height: ROW_H }} />
            ))}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage: `repeating-linear-gradient(90deg, rgba(255,255,255,0.16) 0 1px, transparent 1px ${barW}px), repeating-linear-gradient(90deg, rgba(255,255,255,0.06) 0 1px, transparent 1px ${beatW}px)${grid < 1 ? `, repeating-linear-gradient(90deg, rgba(255,255,255,0.025) 0 1px, transparent 1px ${grid * beatW}px)` : ""}`,
              }}
            />
            {/* Outside the clip's visible part */}
            <div className="pointer-events-none absolute inset-y-0 left-0 bg-black/45" style={{ width: clipStartBeat * beatW }} />
            <div className="pointer-events-none absolute inset-y-0 right-0 bg-black/45" style={{ left: clipEndBeat * beatW }} />
            {midi.notes.map((note, index) => {
              const row = rowOf(note.pitch);
              if (row < 0) return null;
              const isSelected = index === selected;
              return (
                <div
                  key={index}
                  role="gridcell"
                  aria-label={`${rowLabel(midi.instrument, note.pitch)} at beat ${+(note.start + 1).toFixed(2)}`}
                  aria-selected={isSelected}
                  className={`absolute cursor-grab touch-none rounded-[3px] border active:cursor-grabbing ${isSelected ? "z-10 border-white" : "border-black/40"}`}
                  style={{ left: note.start * beatW, top: row * ROW_H + 1, width: Math.max(6, note.length * beatW - 1), height: ROW_H - 2, background: color, opacity: 0.45 + 0.55 * (note.velocity / 127) }}
                  onPointerDown={(event) => {
                    if (event.button === 2) {
                      event.preventDefault();
                      event.stopPropagation();
                      remove(index);
                      return;
                    }
                    if (event.button !== 0) return;
                    setSelected(index);
                    onAudition(midi.instrument, note.pitch, note.velocity);
                    const rect = event.currentTarget.getBoundingClientRect();
                    const onEdge = !drums && event.clientX > rect.right - 6;
                    startDrag(event, { kind: onEdge ? "resize" : "move", index, x: event.clientX, y: event.clientY, original: note, midi });
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    remove(index);
                  }}
                >
                  {!drums ? <span className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize" /> : null}
                </div>
              );
            })}
            <div ref={playheadRef} className="pointer-events-none absolute left-0 top-0 z-20 h-full w-px bg-teal-300 opacity-0 shadow-[0_0_6px_#3dff63]" />
          </div>
        </div>
      </div>
    </section>
  );
}
