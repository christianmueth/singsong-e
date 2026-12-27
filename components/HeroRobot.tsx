"use client";

import Image from "next/image";
import { useState, type CSSProperties } from "react";

/**
 * The singing robot on the homepage. It hops in, sways to the beat, sends out glowing sound rings,
 * and music notes rise from its mic. Hover it, or tap it on a phone, and it dances faster.
 * All motion is CSS (globals.css, "The singing robot") and stops for people who prefer reduced motion.
 */
const NOTES: Array<{ left: string; top: string; delay: string; x: string; r: string; size: number; double?: boolean }> = [
  { left: "70%", top: "48%", delay: "0s", x: "38px", r: "18deg", size: 30 },
  { left: "64%", top: "42%", delay: "1s", x: "-26px", r: "-16deg", size: 26, double: true },
  { left: "76%", top: "52%", delay: "2s", x: "52px", r: "26deg", size: 24 },
  { left: "22%", top: "50%", delay: "1.5s", x: "-40px", r: "-22deg", size: 22, double: true },
];

function Note({ double, size }: { double?: boolean; size: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      {double ? (
        <path d="M9 18.5a3 3 0 1 1-2-2.83V5.5l12-2.5v12.5a3 3 0 1 1-2-2.83V7.1l-8 1.67v9.73Z" />
      ) : (
        <path d="M14 3h2c0 2.5 2 3.5 4 4v2c-1.6-.2-3-.8-4-1.7V17a4 4 0 1 1-2-3.46V3Z" />
      )}
    </svg>
  );
}

export default function HeroRobot() {
  const [dancing, setDancing] = useState(false);

  return (
    <button
      type="button"
      onClick={() => setDancing((on) => !on)}
      data-dancing={dancing}
      aria-pressed={dancing}
      aria-label={dancing ? "Make SingSong-E calm down" : "Make SingSong-E dance"}
      className="hero-robot ai-quiet relative block h-56 w-56 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-teal-300 sm:h-80 sm:w-80"
    >
      <span aria-hidden="true" className="absolute inset-0">
        <span className="hero-ring" />
        <span className="hero-ring" />
        <span className="hero-ring" />
      </span>
      <span aria-hidden="true" className="hero-glow" />
      <span className="hero-robot-body absolute inset-[6%] block">
        <Image
          src="/singsong-elogo.png"
          alt="SingSong-E, a robot singing into a microphone"
          width={320}
          height={320}
          priority
          className="h-full w-full drop-shadow-[0_18px_36px_rgba(61,255,99,0.35)]"
        />
      </span>
      {NOTES.map((note, index) => (
        <span
          key={index}
          aria-hidden="true"
          className="hero-note"
          style={{ left: note.left, top: note.top, animationDelay: note.delay, "--note-x": note.x, "--note-r": note.r } as CSSProperties}
        >
          <Note double={note.double} size={note.size} />
        </span>
      ))}
    </button>
  );
}
