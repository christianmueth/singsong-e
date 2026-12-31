"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { toast } from "sonner";
import { confirmToast } from "@/lib/confirm-toast";
import { EFFECTS } from "@/lib/timeline/effects";
import { projectFromSketch, takeTrySketch, type TrySketch } from "@/lib/timeline/try-sketch";
import { registerCustomInstruments, sanitizeCustom, type DesignResult } from "@/lib/timeline/custom-instruments";
import { demoParts } from "@/lib/timeline/demo";
import { computePeaks, encodeWav, TimelineEngine, type EngineInfo } from "@/lib/timeline/engine";
import GeneratePanel, { type Change, type GenerateForm, type Harmony, type PartVersion } from "@/components/timeline/GeneratePanel";
import SongPanel, { type SketchStep } from "@/components/timeline/SongPanel";
import LyricsPanel from "@/components/timeline/LyricsPanel";
import RemixPanel, { type RemixChoice } from "@/components/timeline/RemixPanel";
import { cancelRemix, remixClip } from "@/lib/timeline/remix-client";
import { REMIX_MAX_SECONDS } from "@/lib/timeline/remix-shared";
import { alignedStart, detectTempo } from "@/lib/timeline/tempo";
import { transcribeClip } from "@/lib/timeline/transcribe";
import { MAX_TRANSCRIBE_SECONDS, modeFor, toClipNotes } from "@/lib/timeline/transcribe-shared";
import { detectDrumHits, drumBands, drumNotes, isDrumSource } from "@/lib/timeline/drum-detect";
import { buildSongClips, cleanForm, describeBrief, lyricsText, songBars, type PartNotes, type SongTrack } from "@/lib/timeline/arrange";
import { ROLE_MIX } from "@/lib/timeline/production";
import PianoRoll from "@/components/timeline/PianoRoll";
import { AUTO, SKETCH_BARS, type Arrangement, type ContextPart, type SongPlan } from "@/lib/timeline/generate";
import { isDrumKit } from "@/lib/timeline/instruments";
import { applySwing, nextStep, roleFromName, roleOf, type Role } from "@/lib/timeline/theory";
import { chromaBySegment, estimateChords, estimateKey, parseChords } from "@/lib/timeline/harmony";
import { createMidiClip, freeTrackAt, instrumentLabel } from "@/lib/timeline/midi";
import { cancelCloudSplit, splitInCloud } from "@/lib/timeline/stems-cloud-client";
import { cancelSplit, freeTracksFor, MAX_SPLIT_SECONDS, MODEL_MB, modelCached, placeStems, splitClipAudio, STEMS, type SplitStatus } from "@/lib/timeline/stems";
import { deleteProject, lastProjectId, listProjects, loadProject, requestPersistence, saveAudio, saveProject, storageAvailable, type ProjectSummary } from "@/lib/timeline/storage";
import {
  addClip,
  barLength,
  beatLength,
  clipEnd,
  commit,
  createProject,
  deleteClip,
  historyOf,
  moveClip,
  newId,
  preview,
  projectLength,
  redo,
  setClipMidi,
  setFades,
  setTempo,
  snapTime,
  splitClip,
  trimEnd,
  trimStart,
  undo,
  updateTrack,
  addTrack,
  deleteTrack,
  dropWrittenParts,
  leftoverProduced,
  withRoom,
  includeTracks,
  emptyTrackCount,
  addCustomInstrument,
  MAX_TRACKS,
  type Clip,
  type History,
  type InstrumentId,
  type MidiData,
  type Project,
  type SketchInfo,
} from "@/lib/timeline/model";

const TRACK_H = 76;
const HEADER_W = 236;
const RULER_H = 30;
const LATENCY_KEY = "singsong-e:timeline-latency-ms";
/** Set once someone has agreed to clips being uploaded for cloud stem splitting. */
const CLOUD_STEMS_OK = "singsong-e:cloud-stems-ok";
/** Seconds the music model gets past the song's last bar, so its ending can ring out; faded at the end. */
const PRODUCE_TAIL = 4;

type Drag =
  | { kind: "move" | "trim-start" | "trim-end" | "fade-in" | "fade-out"; clip: Clip; before: Project; x: number; laneTop: number }
  | { kind: "ruler"; before: Project; x: number; time: number; moved: boolean };

/**
 * SingSong-E's multitrack timeline (beta): eight tracks of audio with cut, trim, fades, loop,
 * snap to beat, unlimited undo, microphone recording with a metronome, a mixer and WAV export.
 */
/** Tempo and first downbeat of an audio buffer, from its first 45 seconds mixed to mono at 11 kHz. */
async function findTempo(buffer: AudioBuffer, beatsPerBar: number) {
  const rate = 11025;
  const seconds = Math.min(45, buffer.duration);
  const offline = new OfflineAudioContext(1, Math.ceil(seconds * rate), rate);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start(0, 0, seconds);
  const rendered = await offline.startRendering();
  return detectTempo(rendered.getChannelData(0), rate, beatsPerBar);
}

const ROLE_NAMES: Record<Role, string> = { drums: "Drums", bass: "Bass", chords: "Chords", melody: "Melody" };

/**
 * A sketch written for "Full song" but not put on the timeline: the project it was placed in
 * (`from`), the result, and how to place it again in a project that has changed since.
 */
type HeldSketch = { from: Project; project: Project; place: (value: Project) => Project };

const REVISIONS: Record<Exclude<Change, "swing" | "lastTwo">, { label: string; instruction: string }> = {
  simpler: { label: "Simpler", instruction: "make it simpler, with fewer notes and more space, keeping the main idea" },
  busier: { label: "Busier", instruction: "make it busier, with more notes and rhythmic movement, keeping the same feel" },
  darker: { label: "Darker", instruction: "make it darker: lower register, more minor colour and softer dynamics" },
};

export default function TimelineEditor() {
  const engineRef = useRef<TimelineEngine | null>(null);
  if (!engineRef.current) engineRef.current = new TimelineEngine();
  const engine = engineRef.current;

  const [history, setHistory] = useState<History>(() => historyOf(createProject()));
  const project = history.present;
  // The project's own designed instruments must be known before anything reads or plays them.
  registerCustomInstruments(project.customInstruments);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // A selected track (its header clicked); a clip and a track aren't selected at once.
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [armedId, setArmedId] = useState("track-1");
  const [metronome, setMetronome] = useState(false);
  const [pps, setPps] = useState(60);
  const [masterVolume, setMasterVolume] = useState(0.9);
  const [latencyMs, setLatencyMs] = useState(0);
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [peaksVersion, setPeaksVersion] = useState(0);
  const [split, setSplit] = useState<SplitStatus | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [generateForm, setGenerateForm] = useState<GenerateForm | null>(null);
  const [lastGeneratedId, setLastGeneratedId] = useState<string | null>(null);
  const [songOpen, setSongOpen] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const noteDragRef = useRef(false);

  const peaksRef = useRef(new Map<string, Float32Array>());
  const dragRef = useRef<Drag | null>(null);
  const gestureRef = useRef<Project | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const heldSketchRef = useRef<HeldSketch | null>(null);
  const takeCount = useRef(0);
  const projectIdRef = useRef<string | null>(null);
  const nameRef = useRef("Untitled project");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [projectName, setProjectName] = useState("Untitled project");
  const [saveState, setSaveState] = useState<"saving" | "saved" | "error" | "off">("saved");
  const [ready, setReady] = useState(false);
  // Edits made before the last project has opened would be replaced by it, so the editor waits.
  const readyRef = useRef(false);
  readyRef.current = ready;
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projectList, setProjectList] = useState<ProjectSummary[]>([]);
  const projectBarRef = useRef<HTMLDivElement>(null);

  // The projects menu closes on Escape or a click outside it.
  useEffect(() => {
    if (!projectsOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (!projectBarRef.current?.contains(event.target as Node)) setProjectsOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProjectsOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [projectsOpen]);

  useEffect(() => {
    const saved = Number(window.localStorage.getItem(LATENCY_KEY));
    if (Number.isFinite(saved)) setLatencyMs(saved);
    engine.onEnded = () => setPlaying(false);
    return () => {
      engine.stop();
      engine.onEnded = null;
    };
  }, [engine]);

  useEffect(() => {
    engine.metronome = metronome;
  }, [engine, metronome]);

  useEffect(() => {
    engine.setMasterVolume(masterVolume);
  }, [engine, masterVolume]);

  // Mix changes apply live; arrangement changes restart playback from the playhead, once a drag ends.
  const lastArrangement = useRef("");
  const syncPlayback = useCallback(() => {
    if (dragRef.current || noteDragRef.current) return;
    const current = projectRef.current;
    const key = JSON.stringify([current.clips, current.loop, current.tempo]);
    if (key === lastArrangement.current) return;
    lastArrangement.current = key;
    if (engine.isPlaying && !engine.isRecording) engine.play(current, engine.position());
  }, [engine]);
  useEffect(() => {
    engine.applyMix(project);
    syncPlayback();
  }, [engine, project, syncPlayback]);

  // Recorded instruments load their samples when first used; playback then switches to them.
  useEffect(() => {
    // No cleanup: an edit while loading must not cancel the switch to the recorded sound.
    void engine.loadInstruments(project).then((changed) => {
      if (changed && engine.isPlaying && !engine.isRecording) engine.play(projectRef.current, engine.position());
    });
  }, [engine, project]);

  // The playhead moves every frame without re-rendering React.
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const position = engine.position();
      if (playheadRef.current) playheadRef.current.style.transform = `translateX(${position * pps}px)`;
      if (timeRef.current) timeRef.current.textContent = formatPosition(projectRef.current, position);
      const scroller = scrollRef.current;
      if (scroller && engine.isPlaying) {
        const x = position * pps;
        if (x > scroller.scrollLeft + scroller.clientWidth - 60 || x < scroller.scrollLeft) scroller.scrollLeft = Math.max(0, x - 80);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [engine, pps]);

  const apply = useCallback((change: (current: Project) => Project) => setHistory((current) => commit(current, change(current.present))), []);

  const wake = useCallback(async () => {
    await engine.ensure();
    setInfo(engine.info());
  }, [engine]);

  const registerBuffer = useCallback(
    (buffer: AudioBuffer) => {
      const id = newId("buf");
      engine.buffers.set(id, buffer);
      peaksRef.current.set(id, computePeaks(buffer));
      setPeaksVersion((value) => value + 1);
      // Audio is saved once, straight away; the timeline that uses it is saved after each edit.
      const projectId = projectIdRef.current;
      if (projectId && storageAvailable()) {
        void saveAudio(id, projectId, buffer).catch(() => {
          setSaveState("error");
          toast.error("This audio couldn't be saved in your browser (storage may be full). Export a WAV to keep it.");
        });
      }
      return id;
    },
    [engine],
  );

  /* ---------- Projects and autosave ---------- */

  const flushSave = useCallback(async () => {
    const projectId = projectIdRef.current;
    if (!projectId || !storageAvailable()) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    setSaveState("saving");
    try {
      await saveProject({ id: projectId, name: nameRef.current.trim() || "Untitled project", updatedAt: Date.now(), project: projectRef.current, takeCount: takeCount.current });
      setSaveState("saved");
    } catch {
      setSaveState("error");
    }
  }, []);

  const startFresh = useCallback(
    async (name = "Untitled project") => {
      engine.stop();
      setPlaying(false);
      engine.buffers.clear();
      peaksRef.current.clear();
      const id = newId("proj");
      projectIdRef.current = id;
      takeCount.current = 0;
      nameRef.current = name;
      setProjectName(name);
      const fresh = createProject();
      projectRef.current = fresh;
      setHistory(historyOf(fresh));
      setSelectedId(null);
      setEditingId(null);
      setLastGeneratedId(null);
      engine.seek(fresh, 0);
      await flushSave();
    },
    [engine, flushSave],
  );

  const openProject = useCallback(
    async (id: string) => {
      if (id === projectIdRef.current) return;
      await flushSave();
      setBusy("Opening project…");
      try {
        const loaded = await loadProject(id);
        if (!loaded) {
          toast.error("That project couldn't be found.");
          return;
        }
        engine.stop();
        setPlaying(false);
        engine.buffers.clear();
        peaksRef.current.clear();
        loaded.buffers.forEach((buffer, bufferId) => {
          engine.buffers.set(bufferId, buffer);
          peaksRef.current.set(bufferId, computePeaks(buffer));
        });
        projectIdRef.current = loaded.record.id;
        takeCount.current = loaded.record.takeCount || 0;
        nameRef.current = loaded.record.name;
        setProjectName(loaded.record.name);
        projectRef.current = loaded.record.project;
        setHistory(historyOf(loaded.record.project));
        setSelectedId(null);
        setPeaksVersion((value) => value + 1);
        engine.seek(loaded.record.project, 0);
        setSaveState("saved");
        setEditingId(null);
        setLastGeneratedId(null);
        const missing = loaded.record.project.clips.filter((clip) => !clip.midi && !loaded.buffers.has(clip.bufferId)).length;
        if (missing) toast.error(`${missing} clip${missing === 1 ? "" : "s"} lost ${missing === 1 ? "its" : "their"} audio (the browser may have cleared storage).`);
      } catch {
        toast.error("That project couldn't be opened.");
      } finally {
        setBusy(null);
      }
    },
    [engine, flushSave],
  );

  const removeProject = useCallback(
    async (id: string, name: string) => {
      if (!(await confirmToast(`Delete "${name}"?`, { description: "Its audio is removed from this browser too. This can't be undone.", confirmLabel: "Delete", danger: true }))) return;
      try {
        await deleteProject(id);
        const rest = (await listProjects()).filter((item) => item.id !== id);
        setProjectList(rest);
        if (id === projectIdRef.current) {
          projectIdRef.current = null;
          if (rest[0]) await openProject(rest[0].id);
          else await startFresh();
        }
      } catch {
        toast.error("That project couldn't be deleted.");
      }
    },
    [openProject, startFresh],
  );

  const refreshProjects = useCallback(async () => {
    if (!storageAvailable()) return;
    try {
      setProjectList(await listProjects());
    } catch {
      setProjectList([]);
    }
  }, []);

  /** Opens a sketch made on the try page as a new project, ready to grow into a full song. */
  const openTrySketch = useCallback(
    async (sketch: TrySketch) => {
      await startFresh(sketch.plan.title);
      const project = projectFromSketch(sketch);
      projectRef.current = project;
      setHistory(historyOf(project));
      engine.seek(project, 0);
      setSongOpen(true);
      toast.success(`"${sketch.plan.title}" from the try page is open as a new project. Press play, or make it a full song.`, { duration: 10000 });
    },
    [engine, startFresh],
  );
  // Open the last project on arrival, or start a new one.
  useEffect(() => {
    if (!storageAvailable()) {
      setSaveState("off");
      setReady(true);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const last = lastProjectId();
        if (last) {
          await openProject(last);
          if (!cancelled && projectIdRef.current === last) return;
        }
        const existing = await listProjects();
        if (cancelled) return;
        if (existing[0]) await openProject(existing[0].id);
        else await startFresh();
      } catch {
        setSaveState("off");
      } finally {
        if (!cancelled) {
          setReady(true);
          // A sketch made on the try page before signing in opens as a new project of its own.
          const pending = takeTrySketch();
          if (pending) void openTrySketch(pending);
        }
      }
    })();
    void requestPersistence();
    return () => {
      cancelled = true;
    };
    // Runs once on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save shortly after each change, and right away when the page is hidden or closed.
  useEffect(() => {
    if (!ready || !projectIdRef.current || saveState === "off") return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    setSaveState("saving");
    saveTimer.current = setTimeout(() => void flushSave(), 700);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.present, projectName, ready]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && saveTimer.current) void flushSave();
    };
    const onLeave = () => {
      if (saveTimer.current) void flushSave();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
    };
  }, [flushSave]);

  /* ---------- Transport ---------- */

  const togglePlay = useCallback(async () => {
    await wake();
    if (engine.isRecording) return;
    if (engine.isPlaying) {
      engine.stop();
      setPlaying(false);
    } else {
      await engine.loadInstruments(projectRef.current, 2500);
      engine.play(projectRef.current, engine.position());
      setPlaying(true);
    }
  }, [engine, wake]);

  const finishTake = useCallback(() => {
    const take = engine.finishRecording(latencyMs);
    engine.stop();
    setPlaying(false);
    setRecording(false);
    if (!take) {
      toast.error("No audio was captured. Check that the microphone is allowed and working.");
      return;
    }
    const bufferId = registerBuffer(take.buffer);
    takeCount.current += 1;
    const clip: Clip = { id: newId("clip"), trackId: armedId, bufferId, name: `Take ${takeCount.current}`, start: take.start, offset: take.offset, duration: Math.max(0.05, take.buffer.duration - take.offset), fadeIn: 0, fadeOut: 0 };
    apply((current) => addClip(current, clip));
    setSelectedId(clip.id);
  }, [apply, armedId, engine, latencyMs, registerBuffer]);

  const stopAll = useCallback(() => {
    if (engine.isRecording) {
      finishTake();
      return;
    }
    engine.stop();
    engine.seek(projectRef.current, 0);
    setPlaying(false);
  }, [engine, finishTake]);

  const toggleRecord = useCallback(async () => {
    await wake();
    if (engine.isRecording) {
      finishTake();
      return;
    }
    try {
      const from = engine.position();
      engine.stop();
      await engine.startRecording();
      engine.play(projectRef.current, from);
      setRecording(true);
      setPlaying(true);
    } catch (error) {
      toast.error(error instanceof Error && error.name === "NotAllowedError" ? "Allow microphone access to record." : "The microphone couldn't be opened.");
    }
  }, [engine, finishTake, wake]);

  const seekTo = useCallback(
    (time: number) => {
      engine.seek(projectRef.current, Math.max(0, time));
    },
    [engine],
  );

  /* ---------- Editing ---------- */

  const splitSelected = useCallback(() => {
    if (!selectedId) return;
    const at = engine.position();
    const result = splitClip(projectRef.current, selectedId, at);
    if (!result.rightId) {
      toast.message("Move the playhead inside the selected clip to cut it there.");
      return;
    }
    setHistory((current) => commit(current, result.project));
  }, [engine, selectedId]);

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    apply((current) => deleteClip(current, selectedId));
    setSelectedId(null);
  }, [apply, selectedId]);

  // Selecting a clip deselects the track.
  useEffect(() => {
    if (selectedId) setSelectedTrackId(null);
  }, [selectedId]);

  /** Deletes a track and its clips, with an Undo button in the notice. */
  const removeTrackAndClips = useCallback(
    (trackId: string) => {
      const before = projectRef.current;
      const track = before.tracks.find((item) => item.id === trackId);
      if (!track) return;
      const clipIds = new Set(before.clips.filter((clip) => clip.trackId === trackId).map((clip) => clip.id));
      const after = deleteTrack(before, trackId);
      setHistory((current) => commit(current, after));
      if (armedId === trackId) setArmedId(after.tracks.find((item) => item.id !== trackId)?.id ?? after.tracks[0].id);
      setSelectedTrackId(null);
      if (selectedId && clipIds.has(selectedId)) setSelectedId(null);
      if (editingId && clipIds.has(editingId)) setEditingId(null);
      const what = clipIds.size ? ` and its ${clipIds.size === 1 ? "clip" : `${clipIds.size} clips`}` : "";
      toast.success(`Deleted "${track.name}"${what}.`, {
        // Undoes only while nothing else has changed since (otherwise Ctrl+Z steps back in order).
        action: { label: "Undo", onClick: () => setHistory((current) => (current.present === after ? undo(current) : current)) },
      });
    },
    [armedId, editingId, selectedId],
  );

  // A running stem split stops when the editor closes.
  useEffect(
    () => () => {
      cancelSplit();
      cancelCloudSplit();
    },
    [],
  );
  // Whether stem splitting runs on a cloud GPU (set up on the server) instead of in this browser.
  const [cloudStems, setCloudStems] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/workspace/stems")
      .then((response) => response.json())
      .then((data: { available?: boolean }) => live && setCloudStems(data.available === true))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  /**
   * Turns audio clips into MIDI notes on a new track. "play": you hear the notes and the source track
   * is muted (for humming a tune). "guide": the notes track is muted and is there for the AI to follow
   * (for vocal and bass stems), while you keep hearing the audio.
   */
  const convertClips = useCallback(
    async (clipIds: string[], purpose: "play" | "guide") => {
      const projectId = projectIdRef.current;
      let made = 0;
      let lastId: string | null = null;
      try {
        for (const clipId of clipIds) {
          const clip = projectRef.current.clips.find((item) => item.id === clipId);
          const buffer = clip && !clip.midi ? engine.buffers.get(clip.bufferId) : undefined;
          if (!clip || !buffer) continue;
          if (clip.duration > MAX_TRANSCRIBE_SECONDS) {
            toast.error(`"${clip.name}" is longer than 10 minutes. Cut it shorter to turn it into notes.`);
            continue;
          }
          const sourceTrack = projectRef.current.tracks.find((track) => track.id === clip.trackId);
          const mode = modeFor(`${sourceTrack?.name ?? ""} ${clip.name}`);
          // Drums have no pitch for the note detector to hear: they get the drum-hit detector.
          const drums = isDrumSource(`${sourceTrack?.name ?? ""} ${clip.name}`);
          let notes: ReturnType<typeof toClipNotes>;
          let current: Project;
          if (drums) {
            setBusy(`${clip.name}: Listening for kick, snare and hi-hat`);
            const hits = detectDrumHits(await drumBands(buffer, clip.offset, clip.duration));
            if (projectIdRef.current !== projectId) return;
            current = withRoom(projectRef.current, (value) => Boolean(freeTrackAt(value, clip.start, clip.duration)));
            notes = drumNotes(hits, current.tempo);
          } else {
            const raw = await transcribeClip(buffer, clip, mode, (text) => setBusy(`${clip.name}: ${text}`));
            if (projectIdRef.current !== projectId) return;
            // Adds a track when none is free where the clip plays (up to the track limit).
            current = withRoom(projectRef.current, (value) => Boolean(freeTrackAt(value, clip.start, clip.duration)));
            notes = toClipNotes(raw, current.tempo, mode);
          }
          if (!notes.length) {
            toast.message(`No clear notes were found in "${clip.name}".`);
            continue;
          }
          const empty = current.tracks.find((track) => !current.clips.some((item) => item.trackId === track.id));
          const trackId = freeTrackAt(current, clip.start, clip.duration, empty?.id);
          if (!trackId) {
            toast.error(`No track is free where "${clip.name}" plays, and the project has the most tracks it can (${MAX_TRACKS}). Clear one first.`);
            continue;
          }
          const instrument = drums ? "rdrums" : mode === "bass" ? "fingerbass" : "piano";
          const durationBeats = clip.duration / beatLength(current);
          const midiClip: Clip = { ...createMidiClip(trackId, clip.start, clip.duration, instrument), name: `${clip.name} (notes)`, midi: { instrument, notes: notes.filter((note) => note.start < durationBeats) } };
          const wasEmpty = !current.clips.some((item) => item.trackId === trackId);
          apply((value) => {
            let next = addClip(includeTracks(value, current), midiClip);
            if (wasEmpty) next = updateTrack(next, trackId, { name: `${sourceTrack?.name && !/^Track \d+$/.test(sourceTrack.name) ? sourceTrack.name : clip.name} notes`.slice(0, 40), mute: purpose === "guide" });
            if (purpose === "play" && sourceTrack) next = updateTrack(next, sourceTrack.id, { mute: true });
            return next;
          });
          made += 1;
          lastId = midiClip.id;
        }
      } catch (error) {
        toast.error(`The notes couldn't be found. ${error instanceof Error ? error.message : ""}`.trim());
        return;
      } finally {
        setBusy(null);
      }
      if (!made) return;
      if (purpose === "guide") toast.success(`Turned ${made === 1 ? "it" : `${made} stems`} into notes on muted tracks. Generate a part and Start a song now follow them; unmute to hear them.`);
      else {
        toast.success("Turned into notes. The original track is muted: pick an instrument in the piano roll, or undo.");
        setSelectedId(lastId);
        setEditingId(lastId);
      }
    },
    [apply, engine],
  );
  const convertRef = useRef(convertClips);
  convertRef.current = convertClips;

  const splitToStems = useCallback(async () => {
    const clip = projectRef.current.clips.find((item) => item.id === selectedId);
    if (!clip || split) return;
    const buffer = engine.buffers.get(clip.bufferId);
    if (!buffer) {
      toast.error("This clip's audio isn't loaded.");
      return;
    }
    if (clip.duration > MAX_SPLIT_SECONDS) {
      toast.error("Stem splitting handles up to 10 minutes at a time. Cut the clip shorter first.");
      return;
    }
    const roomFor = (count: number) => withRoom(projectRef.current, (value) => freeTracksFor(value, clip).length >= count);
    if (freeTracksFor(roomFor(STEMS.length), clip).length < STEMS.length) {
      toast.error(`Splitting needs ${STEMS.length} free tracks where this clip plays, and there isn't room for them within ${MAX_TRACKS} tracks. Clear some tracks or move the clip first.`);
      return;
    }
    if (cloudStems) {
      // Once per browser: say where the audio goes before the first upload.
      const agreed = (() => {
        try {
          return localStorage.getItem(CLOUD_STEMS_OK) === "1";
        } catch {
          return false;
        }
      })();
      if (!agreed) {
        const ok = await confirmToast("Split this clip into stems in the cloud?", {
          description: "Demucs, an open-source AI model, runs on a cloud GPU, so nothing heavy runs on this computer. The clip is uploaded to SingSong-E's storage for the split and deleted once the stems are in your studio.",
          confirmLabel: "Split it",
        });
        if (!ok) return;
        try {
          localStorage.setItem(CLOUD_STEMS_OK, "1");
        } catch {
          /* private mode: ask again next time */
        }
      }
    } else if (
      !(await modelCached()) &&
      !(await confirmToast(`Download the stem splitter (about ${MODEL_MB} MB)?`, {
        description: "Stem splitting uses Demucs, an open-source AI model that runs on your own computer, so your music isn't uploaded. It downloads once and then stays in this browser.",
        confirmLabel: "Download",
      }))
    )
      return;
    const projectId = projectIdRef.current;
    setSplit({ phase: "resampling" });
    try {
      const stems = cloudStems
        ? await splitInCloud(
            buffer,
            clip,
            async (data) => {
              await wake();
              return engine.decode(data);
            },
            setSplit,
          )
        : await splitClipAudio(buffer, clip, setSplit);
      if (projectIdRef.current !== projectId) return;
      if (stems.length === 0) {
        toast.message("No sound was found in this clip to split.");
        return;
      }
      const roomy = roomFor(stems.length);
      if (freeTracksFor(roomy, clip).length < stems.length) {
        toast.error(`The stems need ${stems.length} free tracks where the clip plays, and some were filled while splitting. Clear them and split again.`);
        return;
      }
      const idsBefore = new Set(projectRef.current.clips.map((item) => item.id));
      const placed = placeStems(
        roomy,
        clip,
        stems.map((stem) => ({ label: stem.label, bufferId: registerBuffer(stem.buffer), duration: stem.buffer.duration })),
      );
      if (placed) setHistory((value) => commit(value, placed));
      // Offer to turn the vocal and bass stems into notes the AI can write around.
      const guides = placed ? placed.clips.filter((item) => !idsBefore.has(item.id) && /vocal|bass/i.test(item.name)).map((item) => item.id) : [];
      toast.success(`Split into ${stems.map((stem) => stem.label.toLowerCase()).join(", ")}. The original track is muted so you hear the stems: unmute it any time, or undo.`, {
        duration: 12000,
        action: guides.length ? { label: "Turn vocals and bass into notes", onClick: () => void convertRef.current(guides, "guide") } : undefined,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") toast.message("Stem split cancelled.");
      else toast.error(`The stems couldn't be made. ${error instanceof Error ? error.message : ""}`.trim());
    } finally {
      setSplit(null);
    }
  }, [cloudStems, engine, registerBuffer, selectedId, split, wake]);

  /* ---------- MIDI ---------- */

  const addMidiClip = useCallback(() => {
    const bar = barLength(projectRef.current);
    const start = Math.floor(engine.position() / bar + 1e-6) * bar;
    const duration = bar * 4;
    const current = withRoom(projectRef.current, (value) => Boolean(freeTrackAt(value, start, duration)));
    const trackId = freeTrackAt(current, start, duration, current.clips.find((clip) => clip.id === selectedId)?.trackId);
    if (!trackId) {
      toast.error("No track has room for a 4-bar clip at the playhead. Move the playhead or clear some space.");
      return;
    }
    const clip = createMidiClip(trackId, start, duration);
    apply((value) => addClip(includeTracks(value, current), clip));
    setSelectedId(clip.id);
    setEditingId(clip.id);
  }, [apply, engine, selectedId]);

  /** Note edits from the piano roll: previews while dragging, one undo step when finished. */
  const editMidi = useCallback(
    (clipId: string, midi: MidiData, final: boolean) => {
      const clip = projectRef.current.clips.find((item) => item.id === clipId);
      if (!clip?.midi) return;
      if (!gestureRef.current) gestureRef.current = projectRef.current;
      const before = gestureRef.current;
      // A clip still named after its instrument follows an instrument change.
      const name = midi.instrument !== clip.midi.instrument && clip.name === instrumentLabel(clip.midi.instrument) ? instrumentLabel(midi.instrument) : undefined;
      if (!final) {
        noteDragRef.current = true;
        setHistory((value) => preview(value, setClipMidi(value.present, clipId, midi, name)));
        return;
      }
      noteDragRef.current = false;
      gestureRef.current = null;
      const original = before.clips.find((item) => item.id === clipId)?.midi;
      if (original && JSON.stringify(original) === JSON.stringify(midi)) {
        setHistory((value) => preview(value, before));
        return;
      }
      setHistory((value) => commit(value, setClipMidi(value.present, clipId, midi, name), before));
    },
    [],
  );

  /* ---------- Generate a part ---------- */

  /** Notes of the other MIDI parts in a span, in beats from its start, so new parts fit around them. */
  const contextFor = useCallback((current: Project, start: number, bars: number, excludeIds: string[] = []) => {
    const beat = beatLength(current);
    const end = start + bars * barLength(current);
    const context: ContextPart[] = [];
    for (const clip of current.clips) {
      if (!clip.midi || excludeIds.includes(clip.id) || clip.start >= end || clipEnd(clip) <= start) continue;
      const notes = clip.midi.notes
        .filter((note) => note.start * beat >= clip.offset - 1e-6 && note.start * beat < clip.offset + clip.duration)
        .map((note) => ({ ...note, start: (clip.start + note.start * beat - clip.offset - start) / beat }))
        .filter((note) => note.start >= -1e-6 && note.start < bars * current.beatsPerBar)
        .map((note) => ({ ...note, start: Math.max(0, +note.start.toFixed(4)) }));
      if (notes.length) context.push({ instrument: clip.midi.instrument, name: clip.name, notes });
    }
    return context;
  }, []);

  /** What the song already has (drums, bass, chords, melody), from MIDI instruments and audio track names. */
  const suggestion = (() => {
    const present = new Set<Role>();
    for (const clip of project.clips) {
      if (clip.midi) present.add(roleOf(clip.midi.instrument));
      else {
        const track = project.tracks.find((item) => item.id === clip.trackId);
        const role = roleFromName(track?.name ?? "") ?? roleFromName(clip.name);
        if (role) present.add(role);
      }
    }
    return present.size ? nextStep(present) : null;
  })();

  const openGenerate = useCallback(() => {
    const current = projectRef.current;
    const bar = barLength(current);
    const fromLoop = current.loop.enabled && current.loop.end - current.loop.start >= bar * 0.5;
    const startBar = Math.floor((fromLoop ? current.loop.start : engine.position()) / bar + 1e-6) + 1;
    const bars = fromLoop ? Math.min(16, Math.max(1, Math.round((current.loop.end - current.loop.start) / bar))) : 4;
    setSongOpen(false);
    setGenerateForm((form) => ({ prompt: form?.prompt ?? "", instrument: form?.instrument ?? AUTO, key: form?.key ?? "", chords: form?.chords ?? "", startBar, bars }));
  }, [engine]);

  const detectHarmony = useCallback(
    async (startBar: number, bars: number) => {
      await wake();
      const current = projectRef.current;
      const bar = barLength(current);
      const start = (startBar - 1) * bar;
      const samples = await engine.renderRange(current, start, start + bars * bar);
      const segments = chromaBySegment(samples, 22050, Array.from({ length: bars + 1 }, (_, index) => index * bar));
      const overall = new Array(12).fill(0);
      for (const segment of segments) segment.chroma.forEach((value, index) => (overall[index] += value * segment.level));
      const key = estimateKey(overall);
      if (!key) throw new Error("There's no audio in those bars to listen to (drums are left out). Pick bars with music, or type the key and chords.");
      return { key: key.name, chords: estimateChords(segments, key).map((chord) => (chord === "N" ? "N.C." : chord)) };
    },
    [engine, wake],
  );

  /** Sends a request to the AI route and reads the answer, with plain-language errors. */
  const askAI = useCallback(async <T,>(body: Record<string, unknown>): Promise<T> => {
    // Send the project's designed instruments too, so the server knows any the request uses.
    const customs = projectRef.current.customInstruments?.slice(-16);
    const response = await fetch("/api/workspace/part-generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(customs?.length ? { ...body, customs } : body) });
    let data: { ok?: boolean; error?: string } & T;
    try {
      data = await response.json();
    } catch {
      throw new Error(response.redirected ? "Your session has ended. Sign in again to use the AI." : "The server sent an unexpected answer. Try again.");
    }
    if (!response.ok || !data.ok) throw new Error(data.error || "The AI couldn't do that. Try again.");
    return data;
  }, []);

  /** "Describe your own…" instrument: the AI picks the closest one we have, or designs a sound. */
  const describeInstrument = useCallback(
    async (description: string) => {
      const { design } = await askAI<{ design: DesignResult }>({ mode: "instrument", name: description });
      if (design.kind === "existing") {
        toast.message(`For "${design.request || description}", using ${instrumentLabel(design.id)}: the closest instrument SingSong-E has.`);
        return design.id;
      }
      const instrument = sanitizeCustom(design.instrument);
      if (!instrument) throw new Error("The AI's sound couldn't be used. Try describing it differently.");
      registerCustomInstruments([instrument]);
      apply((current) => addCustomInstrument(current, instrument));
      toast.success(`Made a new sound for "${instrument.label}". It's saved with this project, under Your instruments.`);
      return instrument.id;
    },
    [apply, askAI],
  );

  const generatePart = useCallback(
    async (form: GenerateForm): Promise<{ versions: PartVersion[]; harmony: Harmony }> => {
      const current = projectRef.current;
      const bar = barLength(current);
      const start = (form.startBar - 1) * bar;
      const duration = form.bars * bar;
      // Use the key and chords typed in; otherwise listen to the song for them.
      let harmony: Harmony = { key: form.key.trim(), chords: parseChords(form.chords), source: "typed" };
      if (!harmony.key && !harmony.chords.length) {
        harmony = { key: "", chords: [], source: "none" };
        if (current.clips.some((clip) => !(clip.midi && isDrumKit(clip.midi.instrument)) && clip.start < start + duration && clipEnd(clip) > start)) {
          try {
            const heard = await detectHarmony(form.startBar, form.bars);
            harmony = { key: heard.key, chords: heard.chords, source: "heard" };
          } catch {
            // Nothing tonal to hear: the AI chooses.
          }
        }
      }
      // Check for room before spending an AI request.
      const fits = (value: Project) => Boolean(freeTrackAt(value, start, duration));
      if (!fits(withRoom(current, fits))) throw new Error(`No track is free from bar ${form.startBar} for ${form.bars} bars. Clear some space, or choose other bars under More options.`);
      const data = await askAI<{ versions: { instrument: InstrumentId; notes: MidiData["notes"]; summary: string }[] }>({
        prompt: form.prompt,
        instrument: form.instrument,
        tempo: current.tempo,
        beatsPerBar: current.beatsPerBar,
        bars: form.bars,
        key: harmony.key,
        chords: harmony.chords,
        context: contextFor(current, start, form.bars),
        versions: 3,
      });
      const versions: PartVersion[] = data.versions.map((version, index) => ({ ...version, label: `Version ${index + 1}` }));
      const first = versions[0];
      const latest = withRoom(projectRef.current, fits);
      // Prefer a track that already plays this instrument, then an empty track, then any free one.
      const sameInstrument = latest.tracks.find((track) => latest.clips.some((item) => item.trackId === track.id && item.midi?.instrument === first.instrument) && freeTrackAt(latest, start, duration, track.id) === track.id);
      const emptyTrack = latest.tracks.find((track) => !latest.clips.some((item) => item.trackId === track.id));
      const trackId = freeTrackAt(latest, start, duration, sameInstrument?.id ?? emptyTrack?.id);
      if (!trackId) throw new Error(`No track is free from bar ${form.startBar} for ${form.bars} bars. Clear some space, or choose other bars under More options.`);
      const clip = { ...createMidiClip(trackId, start, duration, first.instrument), name: `${instrumentLabel(first.instrument)} (AI)`, midi: { instrument: first.instrument, notes: first.notes } };
      apply((value) => {
        let next = addClip(includeTracks(value, latest), clip);
        const track = latest.tracks.find((item) => item.id === trackId);
        // An empty track still called "Track N" takes the instrument's name.
        if (track && /^Track \d+$/.test(track.name) && !value.clips.some((item) => item.trackId === trackId)) next = updateTrack(next, trackId, { name: instrumentLabel(first.instrument) });
        return next;
      });
      setLastGeneratedId(clip.id);
      setSelectedId(clip.id);
      return { versions, harmony };
    },
    [apply, askAI, contextFor, detectHarmony],
  );

  /** Swaps the generated clip's notes for another version. */
  const chooseVersion = useCallback(
    (version: PartVersion) => {
      const id = lastGeneratedId;
      if (!id || !projectRef.current.clips.some((clip) => clip.id === id)) {
        toast.error("The generated part was deleted. Press Generate to write a new one.");
        return;
      }
      setHistory((value) => commit(value, setClipMidi(value.present, id, { instrument: version.instrument, notes: version.notes }, `${instrumentLabel(version.instrument)} (AI)`)));
      setSelectedId(id);
    },
    [lastGeneratedId],
  );


  const revisePart = useCallback(
    async (form: GenerateForm, harmony: Harmony, base: PartVersion, change: Change): Promise<PartVersion> => {
      // Swing is done here, exactly and instantly; the rest asks the AI.
      if (change === "swing") {
        const swung = applySwing(base.notes);
        if (swung.every((note, index) => note.start === base.notes[index].start)) throw new Error("This part has no off-beat notes to swing. Try Busier first.");
        return { ...base, notes: swung, label: "Swung", summary: "Off-beats moved later for a swung, triplet feel." };
      }
      const current = projectRef.current;
      const start = (form.startBar - 1) * barLength(current);
      const fromBeat = Math.max(0, form.bars - 2) * current.beatsPerBar;
      const instruction =
        change === "lastTwo"
          ? `rewrite only the last two bars (from beat ${fromBeat}) with a fresh idea, such as a fill or a variation, and keep every note before beat ${fromBeat} exactly as it is`
          : REVISIONS[change].instruction;
      const data = await askAI<{ versions: { instrument: InstrumentId; notes: MidiData["notes"]; summary: string }[] }>({
        prompt: form.prompt,
        instrument: base.instrument,
        tempo: current.tempo,
        beatsPerBar: current.beatsPerBar,
        bars: form.bars,
        key: harmony.key,
        chords: harmony.chords,
        context: contextFor(current, start, form.bars, lastGeneratedId ? [lastGeneratedId] : []),
        revise: { notes: base.notes, instruction },
      });
      const answer = data.versions[0];
      // For a new ending, the first bars stay exactly as they were, whatever the AI sent back.
      const notes = change === "lastTwo" ? [...base.notes.filter((note) => note.start < fromBeat), ...answer.notes.filter((note) => note.start >= fromBeat)] : answer.notes;
      return { instrument: base.instrument, notes, summary: answer.summary, label: change === "lastTwo" ? "New ending" : REVISIONS[change].label };
    },
    [askAI, contextFor, lastGeneratedId],
  );

  const playFromBar = useCallback(
    async (bar: number) => {
      await wake();
      if (engine.isRecording) return;
      engine.play(projectRef.current, Math.max(0, (bar - 1) * barLength(projectRef.current)));
      setPlaying(true);
    },
    [engine, wake],
  );

  /* ---------- Start a song ---------- */

  /** One part for a sketch or song: one version, notes kept in the key, retried once. */
  const writePart = useCallback(
    async (body: Record<string, unknown>): Promise<MidiData["notes"] | null> => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const data = await askAI<{ versions: { notes: MidiData["notes"] }[] }>({ ...body, versions: 1, fitKey: true });
          if (data.versions[0]?.notes.length) return data.versions[0].notes;
        } catch (error) {
          // A rate limit or sign-in problem won't fix itself on a retry.
          if (error instanceof Error && /session|a lot of AI requests|isn't set up/.test(error.message)) throw error;
        }
      }
      return null;
    },
    [askAI],
  );

  const startSong = useCallback(
    async (prompt: string, onStep: (step: SketchStep) => void, hold = false) => {
      if (!readyRef.current) throw new Error("The project is still opening. Try again in a moment.");
      heldSketchRef.current = null;
      const before = projectRef.current;
      // "Try another sketch" replaces the previous sketch (or the full song made from it).
      const previous = before.sketch?.clipIds.filter((id) => before.clips.some((clip) => clip.id === id)) ?? [];
      const strip = (value: Project) => previous.reduce((current, id) => deleteClip(current, id), value);
      const roomy = (value: Project) => withRoom(value, (item) => emptyTrackCount(item) >= 4);
      const base = roomy(strip(before));
      const others = base.clips.length > 0;
      const tempoLocked = others;
      const startBar = previous.length && before.sketch ? before.sketch.startBar : others ? Math.floor(engine.position() / barLength(base) + 1e-6) + 1 : 1;
      const emptyTracks = emptyTrackCount(base);
      if (emptyTracks < 4) throw new Error(`A sketch needs four empty tracks and this project has ${emptyTracks} (it has the most tracks it can, ${MAX_TRACKS}). Start a new project or clear some tracks.`);
      const sketchId = `sk-${newId("s").replace(/[^\w-]/g, "")}`.slice(0, 60);
      // Music already in the project (audio, or notes such as converted vocals): keep its key and follow its notes.
      const sketchStart = (startBar - 1) * barLength(base);
      const existing = contextFor(base, sketchStart, SKETCH_BARS);
      let heard: { key: string; chords: string[] } | null = null;
      if (others) heard = await detectHarmony(startBar, SKETCH_BARS).catch(() => null);
      // In an empty project the AI may choose 3/4 (a waltz feel) as well as 4/4.
      const { plan } = await askAI<{ plan: SongPlan }>({ mode: "plan", prompt, beatsPerBar: base.beatsPerBar, bars: SKETCH_BARS, tempo: base.tempo, tempoLocked, meterLocked: others, key: heard?.key, chords: heard?.chords, sketchId });
      const beatsPerBar = others ? base.beatsPerBar : plan.beatsPerBar === 3 ? 3 : 4;
      const written: { role: Role; instrument: InstrumentId; notes: MidiData["notes"] }[] = [];
      const skipped: string[] = [];
      for (const part of plan.parts) {
        onStep(part.role);
        const notes = await writePart({
          prompt: `${part.description}${plan.feel ? ` The song: ${plan.feel}` : ""}`,
          instrument: part.instrument,
          tempo: plan.tempo,
          beatsPerBar,
          bars: SKETCH_BARS,
          key: plan.key,
          chords: plan.chords,
          context: [...existing, ...written.map((item) => ({ instrument: item.instrument, name: item.role, notes: item.notes }))],
          sketchId,
          role: part.role,
          style: plan.style || undefined,
        });
        if (notes?.length) written.push({ role: part.role, instrument: part.instrument, notes });
        else skipped.push(part.role);
      }
      if (!written.length) throw new Error("The AI couldn't write any of the parts. Try again in a moment.");

      // Everything goes in as one change, so a single Undo removes the whole sketch. The clips keep
      // the same ids each time the sketch is placed (see "hold" below).
      const ids = written.map(() => newId("c"));
      const place = (value: Project) => {
        let next = roomy(strip(value));
        if (!tempoLocked) next = setTempo(next, plan.tempo);
        if (next.beatsPerBar !== beatsPerBar) next = { ...next, beatsPerBar };
        const bar = barLength(next);
        const start = (startBar - 1) * bar;
        const duration = SKETCH_BARS * bar;
        const clipIds: string[] = [];
        const parts: SketchInfo["parts"] = [];
        const missing: string[] = [];
        written.forEach((part, index) => {
          // Reuse the track this role had in the previous sketch, else take an empty one.
          const previousTrack = before.sketch?.parts.find((item) => item.role === part.role)?.trackId;
          const empty = next.tracks.find((track) => !next.clips.some((clip) => clip.trackId === track.id));
          const preferred = previousTrack && freeTrackAt(next, start, duration, previousTrack) === previousTrack ? previousTrack : empty?.id;
          const trackId = freeTrackAt(next, start, duration, preferred);
          if (!trackId) {
            missing.push(part.role);
            return;
          }
          const wasEmpty = !next.clips.some((clip) => clip.trackId === trackId);
          const clip = { ...createMidiClip(trackId, start, duration, part.instrument), id: ids[index], name: `${instrumentLabel(part.instrument)} (AI)`, midi: { instrument: part.instrument, notes: part.notes } };
          next = addClip(next, clip);
          const track = next.tracks.find((item) => item.id === trackId);
          // A fresh track also gets a producer's starting mix for its part (sound, level, stereo place).
          if (wasEmpty && track && /^Track \d+$/.test(track.name)) next = updateTrack(next, trackId, { name: ROLE_NAMES[part.role], ...ROLE_MIX[part.role] });
          clipIds.push(clip.id);
          parts.push({ role: part.role, instrument: part.instrument, trackId, notes: part.notes });
        });
        const project: Project = { ...next, sketch: { plan: { title: plan.title, tempo: plan.tempo, beatsPerBar, key: plan.key, chords: plan.chords, feel: plan.feel, style: plan.style || undefined, prompt }, startBar, parts, clipIds }, lyrics: previous.length ? undefined : next.lyrics };
        return { project, missing, start };
      };
      const from = projectRef.current;
      const placed = place(from);
      skipped.push(...placed.missing);
      const final = placed.project;
      const start = placed.start;
      if (hold) {
        // "Full song": the sketch isn't shown; the full song is written from it and goes in as one change.
        heldSketchRef.current = { from, project: final, place: (value) => place(value).project };
      } else {
        setHistory((value) => commit(value, final));
        projectRef.current = final;
      }
      setSelectedId(null);
      setEditingId(null);
      if (nameRef.current === "Untitled project") {
        nameRef.current = plan.title;
        setProjectName(plan.title);
      }
      engine.seek(final, start);
      return { plan, skipped };
    },
    [askAI, contextFor, detectHarmony, engine, writePart],
  );

  /** Grows the sketch into intro, verses, choruses, a bridge and an outro; optionally with lyrics and a vocal melody. */
  const growSong = useCallback(
    async (held: HeldSketch | null, vocals: boolean, onStep: (text: string) => void) => {
      const before = held?.project ?? projectRef.current;
      const sketch = before.sketch;
      if (!sketch) throw new Error("Write a sketch first.");
      const bar = barLength(before);
      const start = (sketch.startBar - 1) * bar;
      // The default form's length for the first check; the arrangement's own form is checked after it.
      let totalBars = songBars(vocals);
      // The verse is the sketch as it is now, with any edits; if its clips are gone, as first written.
      const verse: PartNotes = {};
      for (const part of sketch.parts) {
        const clip = sketch.full ? undefined : before.clips.find((item) => sketch.clipIds.includes(item.id) && item.trackId === part.trackId && item.midi);
        verse[part.role] = clip?.midi ? clip.midi.notes : part.notes;
      }
      const instruments = Object.fromEntries(sketch.parts.map((part) => {
        const clip = before.clips.find((item) => sketch.clipIds.includes(item.id) && item.trackId === part.trackId && item.midi);
        return [part.role, clip?.midi?.instrument ?? part.instrument];
      })) as Partial<Record<Role, InstrumentId>>;
      const previous = sketch.clipIds.filter((id) => before.clips.some((clip) => clip.id === id));
      const strip = (value: Project) => previous.reduce((current, id) => deleteClip(current, id), value);
      // Check for room before spending AI requests: every sketch track must be free for the whole song.
      const songEnd = start + totalBars * bar;
      // Free tracks for the vocal melody (if any) and the string pad; the pad is skipped if there is no room.
      const freeTracks = (value: Project) => value.tracks.filter((track) => !value.clips.some((clip) => clip.trackId === track.id) && !sketch.parts.some((part) => part.trackId === track.id));
      const base = withRoom(strip(before), (value) => freeTracks(value).length >= (vocals ? 2 : 1));
      const blocked = sketch.parts.filter((part) => base.clips.some((clip) => clip.trackId === part.trackId && clip.start < songEnd && clipEnd(clip) > start));
      if (blocked.length) throw new Error(`Other clips are in the way on the ${blocked.map((part) => ROLE_NAMES[part.role]).join(", ")} track${blocked.length > 1 ? "s" : ""}. The song needs ${totalBars} bars from bar ${sketch.startBar}.`);
      const vocalTrack = vocals ? freeTracks(base)[0] : undefined;
      const padTrack = freeTracks(base)[vocals ? 1 : 0];
      if (vocals && !vocalTrack) throw new Error(`The vocal melody needs one more empty track, and the project has the most tracks it can (${MAX_TRACKS}). Clear one first.`);

      const sketchId = `sg-${newId("s").replace(/[^\w-]/g, "")}`.slice(0, 60);
      onStep("Planning the chorus and bridge");
      const { arrangement } = await askAI<{ arrangement: Arrangement }>({ mode: "arrange", plan: sketch.plan, vocals, beatsPerBar: before.beatsPerBar, sketchId });
      // The section lengths the genre calls for: check the room again for the song's real length.
      const form = cleanForm(arrangement.form);
      totalBars = songBars(vocals, form);
      const formEnd = start + totalBars * bar;
      const crowded = sketch.parts.filter((part) => base.clips.some((clip) => clip.trackId === part.trackId && clip.start < formEnd && clipEnd(clip) > start));
      if (crowded.length) throw new Error(`Other clips are in the way on the ${crowded.map((part) => ROLE_NAMES[part.role]).join(", ")} track${crowded.length > 1 ? "s" : ""}. This song runs ${totalBars} bars from bar ${sketch.startBar}.`);
      const sections = { chorus: { chords: arrangement.chorusChords, idea: arrangement.chorusIdea, notes: {} as PartNotes }, bridge: { chords: arrangement.bridgeChords, idea: arrangement.bridgeIdea, notes: {} as PartNotes } };
      const skipped: string[] = [];
      for (const name of ["chorus", "bridge"] as const) {
        const section = sections[name];
        for (const part of sketch.parts) {
          const instrument = instruments[part.role] ?? part.instrument;
          onStep(`Writing the ${name}: ${ROLE_NAMES[part.role].toLowerCase()}`);
          const notes = await writePart({
            prompt: `The ${name} of the song. ${section.idea} Write the ${part.role} part. In the verse it played: ${describeBrief(verse[part.role])}. The song: ${sketch.plan.feel}`,
            instrument,
            tempo: before.tempo,
            beatsPerBar: before.beatsPerBar,
            bars: SKETCH_BARS,
            key: sketch.plan.key,
            chords: section.chords,
            context: sketch.parts.filter((other) => section.notes[other.role]).map((other) => ({ instrument: instruments[other.role] ?? other.instrument, name: other.role, notes: section.notes[other.role]! })),
            sketchId,
            role: part.role,
            style: sketch.plan.style,
          });
          if (notes) section.notes[part.role] = notes;
          else skipped.push(`${name} ${part.role}`);
        }
      }
      // The second verse is written again as a development of the first, so it isn't a copy. The
      // chords part keeps the verse's harmony as it is; with vocals the melody instrument sits out.
      const verse2: PartNotes = {};
      for (const part of sketch.parts) {
        if (part.role === "chords" || (vocals && part.role === "melody")) continue;
        onStep(`Writing the second verse: ${ROLE_NAMES[part.role].toLowerCase()}`);
        const notes = await writePart({
          prompt: `The second verse of the song. ${arrangement.verse2Idea} Write the ${part.role} part: develop what it played in the first verse (same chords and feel), never a copy of it. In the first verse it played: ${describeBrief(verse[part.role])}. The song: ${sketch.plan.feel}`,
          instrument: instruments[part.role] ?? part.instrument,
          tempo: before.tempo,
          beatsPerBar: before.beatsPerBar,
          bars: SKETCH_BARS,
          key: sketch.plan.key,
          chords: sketch.plan.chords,
          context: sketch.parts.map((other) => ({ instrument: instruments[other.role] ?? other.instrument, name: other.role, notes: verse2[other.role] ?? (other.role === "chords" ? verse.chords : undefined) ?? [] })).filter((other) => other.notes.length),
          sketchId,
          role: part.role,
          style: sketch.plan.style,
        });
        if (notes) verse2[part.role] = notes;
      }
      let vocal: { verse: MidiData["notes"]; chorus: MidiData["notes"]; bridge: MidiData["notes"] } | undefined;
      if (vocals) {
        vocal = { verse: [], chorus: [], bridge: [] };
        const sources = { verse: { chords: sketch.plan.chords, notes: verse, lines: arrangement.lyrics.verse1 }, chorus: { chords: sections.chorus.chords, notes: sections.chorus.notes, lines: arrangement.lyrics.chorus }, bridge: { chords: sections.bridge.chords, notes: sections.bridge.notes, lines: arrangement.lyrics.bridge } };
        for (const name of ["verse", "chorus", "bridge"] as const) {
          onStep(`Writing the vocal melody: ${name}`);
          const source = sources[name];
          const notes = await writePart({
            prompt: `A singable lead vocal melody for the ${name}, for these lyrics (one line per two bars): ${source.lines.slice(0, 4).join(" / ") || "(wordless)"}. About one note per syllable, natural word stress on strong beats, a breath between lines, within a comfortable singing range.${name === "chorus" ? " The chorus melody should be the catchiest, a little higher than the verse." : ""}`,
            instrument: "choir",
            tempo: before.tempo,
            beatsPerBar: before.beatsPerBar,
            bars: SKETCH_BARS,
            key: sketch.plan.key,
            chords: source.chords,
            context: sketch.parts.filter((part) => part.role !== "melody" && source.notes[part.role]).map((part) => ({ instrument: instruments[part.role] ?? part.instrument, name: part.role, notes: source.notes[part.role]! })),
            sketchId,
          });
          if (notes) vocal[name] = notes;
          else skipped.push(`${name} vocal`);
        }
      }

      // Anything changed elsewhere in the project while the song was written is kept.
      const current = projectRef.current;
      const latest = held ? (current === held.from ? base : includeTracks(strip(held.place(current)), base)) : current !== before ? includeTracks(strip(current), base) : base;
      const tracks: SongTrack[] = sketch.parts.map((part) => ({ role: part.role, trackId: part.trackId, instrument: instruments[part.role] ?? part.instrument }));
      if (vocalTrack) tracks.push({ role: "vocal", trackId: vocalTrack.id, instrument: "choir" });
      if (padTrack) tracks.push({ role: "pad", trackId: padTrack.id, instrument: "rstrings" });
      const chords = { verse: sketch.plan.chords, chorus: sections.chorus.chords, bridge: sections.bridge.chords };
      const clips = buildSongClips({ tracks, verse, verse2, chorus: sections.chorus.notes, bridge: sections.bridge.notes, vocal, chords, vocals, key: sketch.plan.key, form, beatsPerBar: before.beatsPerBar, start, barSeconds: bar });
      let next = clips.reduce((value, clip) => addClip(value, clip), latest);
      if (vocalTrack && /^Track \d+$/.test(vocalTrack.name)) next = updateTrack(next, vocalTrack.id, { name: "Vocal melody", ...ROLE_MIX.vocal });
      if (padTrack && /^Track \d+$/.test(padTrack.name) && clips.some((clip) => clip.trackId === padTrack.id)) next = updateTrack(next, padTrack.id, { name: "Strings", ...ROLE_MIX.pad });
      const lyrics = vocals ? lyricsText(sketch.plan.title, arrangement.lyrics, form) : next.lyrics;
      const final: Project = { ...next, lyrics, sketch: { ...sketch, clipIds: clips.map((clip) => clip.id), full: vocals ? "vocals" : "instrumental", form } };
      setHistory((value) => commit(value, final));
      setSelectedId(null);
      setEditingId(null);
      engine.seek(final, start);
      projectRef.current = final;
      if (vocals) setLyricsOpen(true);
      return { bars: totalBars, skipped, lyrics: vocals ? lyrics ?? "" : "" };
    },
    [askAI, engine, writePart],
  );
  const makeFullSong = useCallback(
    async (vocals: boolean, onStep: (text: string) => void) => {
      // A sketch written for "Full song" and not shown yet: grow it, or show it if that fails.
      const held = heldSketchRef.current;
      heldSketchRef.current = null;
      try {
        return await growSong(held, vocals, onStep);
      } catch (error) {
        if (held) {
          const kept = held.place(projectRef.current);
          setHistory((value) => commit(value, kept));
          projectRef.current = kept;
        }
        throw error;
      }
    },
    [growSong],
  );
  /**
   * "Produce it": the full song is sent to ACE-Step (an open-source AI music model) and comes back as
   * finished audio on a new track. The song's own tracks are muted so it is heard alone; Undo removes it.
   */
  const produceSong = useCallback(
    async (onStep: (text: string) => void) => {
      const before = projectRef.current;
      const sketch = before.sketch;
      if (!sketch?.full) throw new Error("Make it a full song first.");
      const vocals = sketch.full === "vocals";
      const bar = barLength(before);
      const start = (sketch.startBar - 1) * bar;
      const songClips = before.clips.filter((clip) => sketch.clipIds.includes(clip.id));
      const instruments = songClips.length
        ? [...new Set(songClips.flatMap((clip) => (clip.midi && clip.midi.instrument !== "choir" ? [instrumentLabel(clip.midi.instrument).replace(/\s*\((recorded|AI)\)/g, "")] : [])))]
        : (sketch.produced?.instruments ?? []);
      onStep("Sending the song to the music studio");
      const begin = await fetch("/api/workspace/produce", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "start", title: sketch.plan.title, feel: sketch.plan.feel, description: sketch.plan.prompt ?? "", style: sketch.plan.style ?? "", instruments, tempo: before.tempo, beatsPerBar: before.beatsPerBar, key: sketch.plan.key, vocals, lyrics: before.lyrics ?? "", duration: Math.round(songBars(vocals, sketch.form) * bar + PRODUCE_TAIL), form: sketch.form }),
      });
      const job = (await begin.json().catch(() => null)) as { ok?: boolean; error?: string; job?: string; service?: string } | null;
      if (!job?.ok || !job.job) throw new Error(job?.error ?? "The music model couldn't be reached. Try again in a moment.");
      const post = (mode: string) => fetch("/api/workspace/produce", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode, job: job.job }) });
      // A RunPod worker that has scaled to zero downloads the model first (a cold start): allow
      // up to 25 minutes, inside RunPod's 30-minute limit for the job. Elsewhere 10 minutes.
      const patience = (job.service === "runpod" ? 25 : 10) * 60 * 1000;
      const began = Date.now();
      const clock = () => {
        const seconds = Math.round((Date.now() - began) / 1000);
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      };
      let audioUrl = "";
      let shown = "queued";
      onStep(`Waiting for the music studio (${clock()})`);
      while (!audioUrl) {
        if (Date.now() - began > patience) {
          void post("cancel").catch(() => undefined);
          throw new Error("The music studio is taking too long. Try again later.");
        }
        await new Promise((resolve) => setTimeout(resolve, 4000));
        const response = await post("status").catch(() => null);
        const state = (await response?.json().catch(() => null)) as { ok?: boolean; status?: string; audioUrl?: string; position?: number | null; error?: string; retrying?: boolean } | null;
        if (state && state.ok === false) throw new Error(state.error ?? "The music model stopped. Try again.");
        if (state?.status === "failed") throw new Error(state.error ?? "The music model couldn't produce this song. Try again.");
        if (state?.status === "done" && state.audioUrl) audioUrl = state.audioUrl;
        else {
          // A check that didn't get through keeps showing the last known state.
          if (state?.status && !state.retrying) shown = state.status;
          onStep(
            shown === "initializing"
              ? `Starting the music studio, can take a few minutes (${clock()})`
              : shown === "generating" || shown === "running"
                ? `Producing the song (${clock()})`
                : `Waiting for the music studio${state?.position ? `, ${state.position} ahead` : ""} (${clock()})`,
          );
        }
      }
      onStep("Bringing the song into your studio");
      const download = await fetch(audioUrl).catch(() => null);
      if (!download?.ok) throw new Error("The produced song couldn't be downloaded. Try again.");
      await wake();
      const buffer = await engine.decode(await download.arrayBuffer());
      const bufferId = registerBuffer(buffer);
      // The finished audio replaces the written parts: their clips go, and so do their tracks once
      // empty (a track that also holds the person's own clips stays). Producing again replaces the
      // last produced audio, on the same track. One Undo brings everything back.
      let next = projectRef.current;
      const current = next.sketch;
      const previous = current?.produced ? next.clips.find((clip) => clip.id === current.produced!.clipId) : (leftoverProduced(next) ?? undefined);
      next = dropWrittenParts({ ...next, clips: next.clips.filter((clip) => clip !== previous) });
      const isEmpty = (value: Project, trackId: string) => !value.clips.some((clip) => clip.trackId === trackId);
      next = withRoom(next, (value) => value.tracks.some((track) => isEmpty(value, track.id)));
      const track = (previous && next.tracks.find((item) => item.id === previous.trackId && isEmpty(next, item.id))) ?? next.tracks.find((item) => isEmpty(next, item.id));
      if (!track) throw new Error(`There's no empty track for the produced song (the project has the most tracks it can, ${MAX_TRACKS}). Clear one and try again.`);
      const clipId = newId("clip");
      next = addClip(next, { id: clipId, trackId: track.id, bufferId, name: `Produced: ${sketch.plan.title}`, start, offset: 0, duration: buffer.duration, fadeIn: Math.min(1.5, buffer.duration / 20), fadeOut: Math.min(PRODUCE_TAIL, buffer.duration / 10) });
      next = updateTrack(next, track.id, { name: "Produced (AI)", effect: undefined, volume: 1, pan: 0, mute: false });
      if (current) next = { ...next, sketch: { ...current, clipIds: [], produced: { clipId, instruments } } };
      const final = next;
      setHistory((value) => commit(value, final));
      projectRef.current = final;
      setSelectedId(null);
      setEditingId(null);
      setArmedId((armed) => (final.tracks.some((item) => item.id === armed) ? armed : track.id));
      engine.seek(final, start);
      return { seconds: buffer.duration };
    },
    [engine, registerBuffer, wake],
  );
  /** For a song produced by an earlier version, which kept the written parts muted: keep only the produced audio. */
  const keepProduced = useCallback(() => {
    const before = projectRef.current;
    const produced = leftoverProduced(before);
    if (!produced || !before.sketch) return;
    const songClips = before.clips.filter((clip) => before.sketch!.clipIds.includes(clip.id));
    const instruments = [...new Set(songClips.flatMap((clip) => (clip.midi && clip.midi.instrument !== "choir" ? [instrumentLabel(clip.midi.instrument).replace(/\s*\((recorded|AI)\)/g, "")] : [])))];
    const dropped = dropWrittenParts(before);
    const final: Project = { ...dropped, sketch: { ...dropped.sketch!, produced: { clipId: produced.id, instruments } } };
    setHistory((value) => commit(value, final));
    projectRef.current = final;
    setSelectedId(null);
    setEditingId(null);
    setArmedId((armed) => (final.tracks.some((item) => item.id === armed) ? armed : produced.trackId));
    toast.success("Kept only the produced audio.", { action: { label: "Undo", onClick: () => setHistory((current) => (current.present === final ? undo(current) : current)) } });
  }, []);
  const [produceAvailable, setProduceAvailable] = useState(false);
  const [remixAvailable, setRemixAvailable] = useState(false);
  useEffect(() => {
    let live = true;
    fetch("/api/workspace/produce")
      .then((response) => response.json())
      .then((data: { available?: boolean; remix?: boolean }) => {
        if (!live) return;
        setProduceAvailable(data.available === true);
        setRemixAvailable(data.remix === true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  /* ---------- Remix ---------- */

  const [remixId, setRemixId] = useState<string | null>(null);
  const remixClipObj = remixId ? (project.clips.find((clip) => clip.id === remixId && !clip.midi) ?? null) : null;
  /**
   * Remix: the clip is remade by the music model in the chosen style. The result goes on a free track
   * where the clip plays, and the clip's own track is muted so the remix is heard; one Undo reverts it.
   */
  const remixSelected = useCallback(
    async (choice: RemixChoice, onStep: (text: string) => void) => {
      const before = projectRef.current;
      const clip = before.clips.find((item) => item.id === remixId);
      if (!clip || clip.midi) throw new Error("Select an audio clip to remix.");
      const buffer = engine.buffers.get(clip.bufferId);
      if (!buffer) throw new Error("This clip's audio isn't loaded.");
      const lyrics = before.lyrics ?? "";
      const remix = await remixClip(
        buffer,
        clip,
        { ...choice, lyrics: choice.vocals ? lyrics : "", title: before.sketch?.plan.title || clip.name, tempo: before.tempo, beatsPerBar: before.beatsPerBar, key: before.sketch?.plan.key ?? "" },
        async (data) => {
          await wake();
          return engine.decode(data);
        },
        onStep,
      );
      const bufferId = registerBuffer(remix);
      let next = withRoom(projectRef.current, (value) => Boolean(freeTrackAt(value, clip.start, remix.duration)));
      const trackId = freeTrackAt(next, clip.start, remix.duration);
      if (!trackId) throw new Error(`There's no free track for the remix (the project has the most tracks it can, ${MAX_TRACKS}). Clear one and try again.`);
      next = addClip(next, { id: newId("clip"), trackId, bufferId, name: `Remix: ${clip.name}`, start: clip.start, offset: 0, duration: remix.duration, fadeIn: Math.min(0.5, remix.duration / 20), fadeOut: Math.min(2, remix.duration / 10) });
      next = updateTrack(next, trackId, { name: "Remix (AI)", effect: undefined, volume: 1, pan: 0, mute: false });
      if (trackId !== clip.trackId && next.clips.some((item) => item.id === clip.id)) next = updateTrack(next, clip.trackId, { mute: true });
      const final = next;
      setHistory((value) => commit(value, final));
      projectRef.current = final;
      engine.seek(final, clip.start);
      return { seconds: remix.duration };
    },
    [engine, registerBuffer, remixId, wake],
  );
  const getPosition = useCallback(() => engine.position(), [engine]);
  const audition = useCallback((instrument: InstrumentId, pitch: number, velocity: number) => void engine.previewNote(instrument, pitch, velocity), [engine]);

  const placeFiles = useCallback(
    async (files: FileList | File[], trackId?: string, at?: number) => {
      const list = Array.from(files).filter((file) => file.type.startsWith("audio/") || /\.(wav|mp3|ogg|m4a|aac|flac|webm)$/i.test(file.name));
      if (list.length === 0 || !readyRef.current) return;
      setBusy("Loading audio…");
      try {
        await wake();
        let current = projectRef.current;
        const start = at ?? engine.position();
        let trackIndex = Math.max(0, current.tracks.findIndex((track) => track.id === (trackId ?? current.clips.find((clip) => clip.id === selectedId)?.trackId ?? current.tracks[0].id)));
        const emptyProject = current.clips.length === 0;
        let tempoNote: { bpm: number; name: string; applied: boolean } | null = null;
        for (const [index, file] of list.entries()) {
          const buffer = await engine.decode(await file.arrayBuffer());
          const bufferId = registerBuffer(buffer);
          const track = current.tracks[Math.min(trackIndex, current.tracks.length - 1)];
          const name = file.name.replace(/\.[^.]+$/, "");
          let clipStart = snapTime(current, start);
          // The first song imported: find its tempo and beats, so the grid can follow it.
          if (index === 0 && buffer.duration >= 6) {
            setBusy("Finding the tempo…");
            const found = await findTempo(buffer, current.beatsPerBar).catch(() => null);
            if (found && found.confidence >= 0.4) {
              if (emptyProject) {
                current = setTempo(current, found.bpm);
                clipStart = alignedStart(found.firstDownbeat, barLength(current), Math.floor(start / barLength(current) + 1e-6) * barLength(current));
                tempoNote = { bpm: found.bpm, name, applied: true };
              } else if (Math.abs(found.bpm - current.tempo) > 1) tempoNote = { bpm: found.bpm, name, applied: false };
            }
          }
          current = addClip(current, { id: newId("clip"), trackId: track.id, bufferId, name, start: clipStart, offset: 0, duration: buffer.duration, fadeIn: 0, fadeOut: 0 });
          trackIndex += 1;
        }
        const next = current;
        setHistory((value) => commit(value, next));
        if (tempoNote?.applied) toast.success(`Tempo set to ${tempoNote.bpm} BPM to match "${tempoNote.name}", and its first downbeat lined up with a bar line. Press Undo to put it back.`);
        else if (tempoNote) {
          const bpm = tempoNote.bpm;
          toast(`"${tempoNote.name}" sounds like ${bpm} BPM; the project is at ${next.tempo}.`, { action: { label: `Use ${bpm} BPM`, onClick: () => apply((value) => setTempo(value, bpm)) } });
        }
      } catch {
        toast.error("That file couldn't be read as audio.");
      } finally {
        setBusy(null);
      }
    },
    [apply, engine, registerBuffer, selectedId, wake],
  );

  const loadDemo = useCallback(async () => {
    await wake();
    const ctx = engine.ctx;
    if (!ctx) return;
    const current = projectRef.current;
    const parts = demoParts(ctx.sampleRate, current.tempo, 4, current.beatsPerBar);
    let next: Project = { ...current, loop: { enabled: true, start: 0, end: 4 * barLength(current) } };
    parts.forEach((part, index) => {
      const buffer = ctx.createBuffer(1, part.data.length, ctx.sampleRate);
      buffer.copyToChannel(part.data, 0);
      const bufferId = registerBuffer(buffer);
      const track = next.tracks[index];
      next = updateTrack(next, track.id, { name: part.name });
      next = addClip(next, { id: newId("clip"), trackId: track.id, bufferId, name: part.name, start: 0, offset: 0, duration: buffer.duration, fadeIn: 0, fadeOut: 0 });
    });
    setHistory((value) => commit(value, next));
    toast.success("Eight demo loops loaded. Press play: if any track drifts, you'll hear doubled hits.");
  }, [engine, registerBuffer, wake]);

  const exportMix = useCallback(async () => {
    if (projectRef.current.clips.length === 0) {
      toast.message("Add some audio first.");
      return;
    }
    setBusy("Rendering the mix…");
    try {
      await wake();
      await engine.loadInstruments(projectRef.current);
      const rendered = await engine.renderMix(projectRef.current);
      const url = URL.createObjectURL(encodeWav(rendered));
      const link = document.createElement("a");
      link.href = url;
      link.download = "singsong-e-mix.wav";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      toast.error("The mix couldn't be rendered.");
    } finally {
      setBusy(null);
    }
  }, [engine, wake]);

  /* ---------- Keyboard shortcuts ---------- */

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!readyRef.current) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        setHistory((current) => (event.shiftKey ? redo(current) : undo(current)));
      } else if (mod && event.key.toLowerCase() === "y") {
        event.preventDefault();
        setHistory(redo);
      } else if (event.code === "Space") {
        event.preventDefault();
        void togglePlay();
      } else if (!mod && event.key.toLowerCase() === "s") {
        splitSelected();
      } else if (!mod && event.key.toLowerCase() === "r") {
        void toggleRecord();
      } else if (!mod && event.key.toLowerCase() === "l") {
        apply((current) => ({ ...current, loop: { ...current.loop, enabled: !current.loop.enabled } }));
      } else if (event.key === "Delete" || event.key === "Backspace") {
        if (selectedId) {
          event.preventDefault();
          deleteSelected();
        } else if (selectedTrackId) {
          event.preventDefault();
          removeTrackAndClips(selectedTrackId);
        }
      } else if (event.key === "Escape" && selectedTrackId) {
        setSelectedTrackId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [apply, deleteSelected, removeTrackAndClips, selectedId, selectedTrackId, splitSelected, togglePlay, toggleRecord]);

  /* ---------- Dragging clips and the ruler ---------- */

  const timeAtClientX = useCallback(
    (clientX: number) => {
      const lanes = lanesRef.current;
      if (!lanes) return 0;
      return Math.max(0, (clientX - lanes.getBoundingClientRect().left) / pps);
    },
    [pps],
  );

  const startDrag = useCallback(
    (event: ReactPointerEvent, drag: Drag) => {
      event.preventDefault();
      event.stopPropagation();
      dragRef.current = drag;
      const onMove = (moveEvent: PointerEvent) => {
        const current = dragRef.current;
        if (!current) return;
        const dt = (moveEvent.clientX - current.x) / pps;
        if (current.kind === "ruler") {
          if (Math.abs(moveEvent.clientX - current.x) > 4) current.moved = true;
          if (!current.moved) return;
          const now = snapTime(current.before, timeAtClientX(moveEvent.clientX));
          const from = snapTime(current.before, current.time);
          const start = Math.min(from, now);
          const end = Math.max(from, now);
          if (end - start > 0.05) setHistory((value) => preview(value, { ...current.before, loop: { enabled: true, start, end } }));
          return;
        }
        const { clip, before } = current;
        let next = before;
        if (current.kind === "move") {
          const lane = Math.floor((moveEvent.clientY - current.laneTop) / TRACK_H);
          const track = before.tracks[Math.min(Math.max(lane, 0), before.tracks.length - 1)];
          next = moveClip(before, clip.id, snapTime(before, clip.start + dt), track.id);
        } else if (current.kind === "trim-start") {
          next = trimStart(before, clip.id, snapTime(before, clip.start + dt));
        } else if (current.kind === "trim-end") {
          // A MIDI clip can be lengthened freely; a recording only up to the end of its audio.
          const limit = clip.midi ? Number.POSITIVE_INFINITY : engine.buffers.get(clip.bufferId)?.duration ?? clip.offset + clip.duration;
          next = trimEnd(before, clip.id, snapTime(before, clipEnd(clip) + dt), limit);
        } else if (current.kind === "fade-in") {
          next = setFades(before, clip.id, { fadeIn: clip.fadeIn + dt });
        } else {
          next = setFades(before, clip.id, { fadeOut: clip.fadeOut - dt });
        }
        setHistory((value) => preview(value, next));
      };
      const onUp = (upEvent: PointerEvent) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        const current = dragRef.current;
        dragRef.current = null;
        if (!current) return;
        if (current.kind === "ruler" && !current.moved) {
          setHistory((value) => preview(value, current.before));
          seekTo(snapTime(current.before, timeAtClientX(upEvent.clientX)));
          return;
        }
        setHistory((value) => commit(value, value.present, current.before));
        syncPlayback();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [engine, pps, seekTo, syncPlayback, timeAtClientX],
  );

  /* ---------- Mixer gestures: one undo step per slider drag ---------- */

  const beginGesture = () => {
    if (!gestureRef.current) gestureRef.current = projectRef.current;
  };
  const endGesture = () => {
    const before = gestureRef.current;
    gestureRef.current = null;
    if (before) setHistory((value) => commit(value, value.present, before));
  };
  const liveTrack = (trackId: string, change: Parameters<typeof updateTrack>[2]) => {
    if (!gestureRef.current) gestureRef.current = projectRef.current;
    setHistory((value) => preview(value, updateTrack(value.present, trackId, change)));
  };

  /* ---------- Layout ---------- */

  const length = projectLength(project);
  const totalSeconds = Math.max(length + barLength(project) * 4, project.loop.end + barLength(project) * 2, 40);
  const width = Math.ceil(totalSeconds * pps);
  const bar = barLength(project);
  const beat = beatLength(project);
  const barCount = Math.ceil(totalSeconds / bar);
  const selected = project.clips.find((clip) => clip.id === selectedId) ?? null;
  const selectedTrack = selected ? null : (project.tracks.find((track) => track.id === selectedTrackId) ?? null);
  const editingClip = project.clips.find((clip): clip is Clip & { midi: MidiData } => clip.id === editingId && Boolean(clip.midi));
  const editingTrack = editingClip ? project.tracks.find((track) => track.id === editingClip.trackId) : undefined;

  return (
    <div className="relative overflow-hidden rounded-[1.75rem] border border-white/10 bg-[#06140b] text-slate-100 shadow-[0_30px_80px_rgba(3,19,10,0.35)]" aria-busy={!ready}>
      {!ready ? <div className="absolute inset-0 z-50 cursor-wait bg-[#06140b]/50" aria-hidden="true" /> : null}
      {/* Project: name, save state and the projects menu */}
      <div ref={projectBarRef} className="relative flex flex-wrap items-center gap-2 border-b border-white/10 bg-black/20 px-3 py-2 sm:px-4">
        <input
          value={projectName}
          onChange={(event) => {
            nameRef.current = event.target.value;
            setProjectName(event.target.value);
          }}
          aria-label="Project name"
          className="min-w-[10rem] max-w-xs flex-1 rounded-lg bg-transparent px-2 py-1 font-display text-lg font-semibold text-white outline-none hover:bg-white/5 focus:bg-black/40"
        />
        <span className={`text-xs ${saveState === "error" ? "text-red-400" : "text-slate-400"}`} role="status" aria-live="polite">
          {!ready ? "Loading your project…" : saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved in this browser" : saveState === "error" ? "Not saved: browser storage is full or blocked. Export a WAV to keep your work." : "Autosave is off in this browser"}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            aria-expanded={projectsOpen}
            onClick={() => {
              setProjectsOpen((open) => !open);
              void refreshProjects();
            }}
            className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white hover:bg-white/10"
          >
            Projects
          </button>
          <button type="button" onClick={() => void startFresh().then(refreshProjects)} disabled={saveState === "off"} className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white hover:bg-white/10 disabled:opacity-40">
            New project
          </button>
        </div>
        {projectsOpen ? (
          <div className="absolute right-3 top-full z-40 mt-1 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-white/10 bg-[#0a1f12] p-2 shadow-2xl">
            <p className="px-2 pb-1 pt-1 text-[11px] uppercase tracking-[0.14em] text-slate-400">Saved in this browser</p>
            {projectList.length === 0 ? <p className="px-2 py-3 text-sm text-slate-400">No saved projects yet.</p> : null}
            <ul className="max-h-72 overflow-y-auto">
              {projectList.map((item) => (
                <li key={item.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setProjectsOpen(false);
                      void openProject(item.id);
                    }}
                    className={`min-w-0 flex-1 rounded-xl px-2 py-2 text-left hover:bg-white/5 ${item.id === projectIdRef.current ? "bg-teal-300/10" : ""}`}
                  >
                    <span className="block truncate text-sm font-medium text-white">{item.name}</span>
                    <span className="block text-xs text-slate-400">
                      {item.clipCount} clip{item.clipCount === 1 ? "" : "s"} · {new Date(item.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                      {item.id === projectIdRef.current ? " · open" : ""}
                    </span>
                  </button>
                  <button type="button" aria-label={`Delete ${item.name}`} title="Delete" onClick={() => void removeProject(item.id, item.name)} className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-red-400">
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></svg>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      {/* Transport and tools */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-3 sm:px-4">
        <div className="flex items-center gap-1.5">
          <ToolButton label={playing && !recording ? "Pause (Space)" : "Play (Space)"} onClick={() => void togglePlay()} active={playing && !recording} disabled={recording}>
            {playing && !recording ? <path d="M7 5h3v14H7zM14 5h3v14h-3z" /> : <path d="M7 4.5v15l12-7.5z" />}
          </ToolButton>
          <ToolButton label="Stop and go to start" onClick={stopAll}>
            <path d="M6 6h12v12H6z" />
          </ToolButton>
          <ToolButton label={recording ? "Stop recording (R)" : "Record on the armed track (R)"} onClick={() => void toggleRecord()} active={recording} danger>
            <circle cx="12" cy="12" r="6" />
          </ToolButton>
        </div>
        <span ref={timeRef} className="min-w-[9.5rem] rounded-lg bg-black/40 px-3 py-1.5 font-mono text-sm tabular-nums text-teal-300" aria-live="off">
          1.1 · 0:00.000
        </span>
        <label className="flex items-center gap-1.5 text-xs text-slate-300">
          BPM
          <input
            type="number"
            min={40}
            max={240}
            value={project.tempo}
            onChange={(event) => {
              const tempo = Math.min(240, Math.max(40, Number(event.target.value) || 120));
              apply((current) => setTempo(current, tempo));
            }}
            className="w-16 rounded-lg border border-white/15 bg-black/40 px-2 py-1 text-sm text-white"
          />
        </label>
        <Toggle on={metronome} onClick={() => void wake().then(() => setMetronome((value) => !value))}>Metronome</Toggle>
        <Toggle on={project.snap} onClick={() => apply((current) => ({ ...current, snap: !current.snap }))}>Snap to beat</Toggle>
        <Toggle on={project.loop.enabled} onClick={() => apply((current) => ({ ...current, loop: { ...current.loop, enabled: !current.loop.enabled } }))}>Loop (L)</Toggle>
        <span className="mx-1 hidden h-6 w-px bg-white/10 sm:block" />
        <ToolButton label="Undo (Ctrl+Z)" onClick={() => setHistory(undo)} disabled={history.past.length === 0}>
          <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </ToolButton>
        <ToolButton label="Redo (Ctrl+Shift+Z)" onClick={() => setHistory(redo)} disabled={history.future.length === 0}>
          <path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </ToolButton>
        <ToolButton label="Cut the selected clip at the playhead (S)" onClick={splitSelected} disabled={!selected}>
          <path d="M6 4v16M18 4v16M6 12h12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </ToolButton>
        <ToolButton label="Delete the selected clip (Delete)" onClick={deleteSelected} disabled={!selected}>
          <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </ToolButton>
        {selectedTrack ? (
          <button
            type="button"
            onClick={() => removeTrackAndClips(selectedTrack.id)}
            title="Delete the selected track and its clips (Delete)"
            className="rounded-full border border-red-400/40 bg-red-500/10 px-3 py-1.5 text-sm text-red-100 hover:bg-red-500/20"
          >
            Delete track: {selectedTrack.name}
          </button>
        ) : null}
        {selected?.midi ? (
          <button type="button" onClick={() => setEditingId(selected.id)} className="rounded-full border border-teal-300/40 bg-teal-300/10 px-3 py-1.5 text-sm text-teal-100 hover:bg-teal-300/20">
            Edit notes
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => void splitToStems()}
          disabled={!selected || Boolean(selected.midi) || Boolean(split) || recording}
          title={selected?.midi ? "Stem splitting works on recorded audio, not MIDI clips" : "Split the selected clip into vocals, drums, bass and other, each on its own track"}
          className="rounded-full border border-teal-300/40 bg-teal-300/10 px-3 py-1.5 text-sm text-teal-100 hover:bg-teal-300/20 disabled:opacity-40"
        >
          Split into stems
        </button>
        <button
          type="button"
          onClick={() => selected && void convertClips([selected.id], /vocal|bass/i.test(selected.name) ? "guide" : "play")}
          disabled={!selected || Boolean(selected.midi) || Boolean(busy) || recording}
          title="Turn the selected audio (humming, singing, a bass line or a stem) into notes you can edit and play on any instrument"
          className="rounded-full border border-teal-300/40 bg-teal-300/10 px-3 py-1.5 text-sm text-teal-100 hover:bg-teal-300/20 disabled:opacity-40"
        >
          Convert to notes
        </button>
        {remixAvailable ? (
          <button
            type="button"
            onClick={() => selected && setRemixId(selected.id)}
            disabled={!selected || Boolean(selected.midi) || recording}
            title={selected?.midi ? "Remix works on recorded audio, not MIDI clips" : "Remake the selected audio in a new style with the AI music model"}
            className="rounded-full border border-teal-300/40 bg-teal-300/10 px-3 py-1.5 text-sm text-teal-100 hover:bg-teal-300/20 disabled:opacity-40"
          >
            Remix
          </button>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { setGenerateForm(null); setSongOpen(true); }} disabled={recording} className="rounded-full border border-teal-300/50 bg-teal-300/15 px-3 py-1.5 text-sm font-medium text-teal-50 hover:bg-teal-300/25 disabled:opacity-40">Start a song</button>
          {project.lyrics ? <button type="button" onClick={() => setLyricsOpen((open) => !open)} aria-pressed={lyricsOpen} className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white hover:bg-white/10">Lyrics</button> : null}
          <button type="button" onClick={openGenerate} disabled={recording} className="rounded-full border border-teal-300/50 bg-teal-300/15 px-3 py-1.5 text-sm font-medium text-teal-50 hover:bg-teal-300/25 disabled:opacity-40">Generate a part</button>
          <button type="button" onClick={addMidiClip} disabled={recording} className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white hover:bg-white/10 disabled:opacity-40">New MIDI clip</button>
          <button type="button" onClick={() => fileRef.current?.click()} className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white hover:bg-white/10">Import audio</button>
          <button type="button" onClick={() => void loadDemo()} className="rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-sm text-white hover:bg-white/10">Load demo loops</button>
          <button type="button" onClick={() => void exportMix()} className="rounded-full bg-teal-300 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-teal-200">Export WAV</button>
          <input
            ref={fileRef}
            type="file"
            accept="audio/*"
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files) void placeFiles(event.target.files);
              event.target.value = "";
            }}
          />
        </div>
      </div>

      {split ? (
        <SplitProgress
          status={split}
          onCancel={() => {
            cancelSplit();
            cancelCloudSplit();
          }}
        />
      ) : null}

      {/* Tracks */}
      <div className="flex">
        <div className="shrink-0 border-r border-white/10 bg-black/20" style={{ width: HEADER_W }}>
          <div style={{ height: RULER_H }} className="flex items-center justify-between border-b border-white/10 px-3 text-[11px] uppercase tracking-[0.14em] text-slate-400">
            <span>Tracks</span>
            <label className="flex items-center gap-1 normal-case tracking-normal" title="Zoom">
              <span className="sr-only">Zoom</span>
              <input type="range" min={20} max={240} value={pps} onChange={(event) => setPps(Number(event.target.value))} className="w-20" />
            </label>
          </div>
          {project.tracks.map((track) => (
            <div
              key={track.id}
              style={{ height: TRACK_H }}
              data-track-selected={selectedTrackId === track.id || undefined}
              onClick={() => {
                setSelectedTrackId(track.id);
                setSelectedId(null);
              }}
              title="Click to select this track (Delete removes it)"
              className={`flex flex-col justify-center gap-1 border-b border-white/5 px-3 ${selectedTrackId === track.id ? "bg-teal-300/10 shadow-[inset_3px_0_0_rgb(94,234,212)]" : "hover:bg-white/[0.03]"}`}
            >
              <div className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: track.color, boxShadow: `0 0 8px ${track.color}` }} />
                <input
                  value={track.name}
                  onFocus={beginGesture}
                  onChange={(event) => liveTrack(track.id, { name: event.target.value })}
                  onBlur={endGesture}
                  aria-label="Track name"
                  className="min-w-0 flex-1 truncate rounded bg-transparent px-1 text-sm font-medium text-white outline-none focus:bg-black/40"
                />
                <SmallToggle on={track.mute} onClick={() => apply((current) => updateTrack(current, track.id, { mute: !track.mute }))} label="Mute" tone="amber">M</SmallToggle>
                <SmallToggle on={track.solo} onClick={() => apply((current) => updateTrack(current, track.id, { solo: !track.solo }))} label="Solo" tone="teal">S</SmallToggle>
                <SmallToggle on={armedId === track.id} onClick={() => setArmedId(track.id)} label="Arm for recording" tone="red">●</SmallToggle>
              </div>
              <div className="flex items-center gap-2 text-[10px] text-slate-400">
                <span>Vol</span>
                <input type="range" min={0} max={1.5} step={0.01} value={track.volume} aria-label={`${track.name} volume`} onPointerDown={beginGesture} onPointerUp={endGesture} onKeyUp={endGesture} onChange={(event) => liveTrack(track.id, { volume: Number(event.target.value) })} className="w-20" />
                <span>Pan</span>
                <input type="range" min={-1} max={1} step={0.01} value={track.pan} aria-label={`${track.name} pan`} onPointerDown={beginGesture} onPointerUp={endGesture} onKeyUp={endGesture} onDoubleClick={() => apply((current) => updateTrack(current, track.id, { pan: 0 }))} onChange={(event) => liveTrack(track.id, { pan: Number(event.target.value) })} className="w-14" />
              </div>
              <label className="flex items-center gap-2 text-[10px] text-slate-400">
                <span>Sound</span>
                <select
                  value={track.effect ?? "dry"}
                  aria-label={`${track.name} sound`}
                  title={EFFECTS.find((effect) => effect.id === (track.effect ?? "dry"))?.hint}
                  onChange={(event) => apply((current) => updateTrack(current, track.id, { effect: event.target.value === "dry" ? undefined : event.target.value }))}
                  className="rounded border border-white/10 bg-black/40 px-1 py-0.5 text-[10px] text-slate-200 outline-none focus:border-teal-400"
                >
                  {EFFECTS.map((effect) => (
                    <option key={effect.id} value={effect.id}>
                      {effect.label}
                    </option>
                  ))}
                </select>
                {(project.tracks.length > 1 || project.clips.some((clip) => clip.trackId === track.id)) && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeTrackAndClips(track.id);
                    }}
                    aria-label={`Delete ${track.name}`}
                    title="Delete this track and its clips"
                    className="ml-auto rounded px-1.5 text-xs text-slate-500 hover:bg-red-500/20 hover:text-red-200"
                  >
                    ×
                  </button>
                )}
              </label>
            </div>
          ))}
          <div className="flex h-10 items-center px-3">
            <button
              type="button"
              onClick={() => apply((current) => addTrack(current))}
              disabled={project.tracks.length >= MAX_TRACKS}
              title={project.tracks.length >= MAX_TRACKS ? `Projects can have up to ${MAX_TRACKS} tracks` : undefined}
              className="rounded-full border border-white/15 px-3 py-1 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              + Add track
            </button>
            <span className="ml-2 text-[10px] text-slate-500">
              {project.tracks.length} of {MAX_TRACKS}
            </span>
          </div>
        </div>

        <div ref={scrollRef} className="relative min-w-0 flex-1 overflow-x-auto">
          <div className="relative" style={{ width }}>
            {/* Ruler: click to move the playhead, drag to set the loop. */}
            <div
              style={{ height: RULER_H }}
              className="relative cursor-pointer select-none border-b border-white/10 bg-black/30"
              onPointerDown={(event) => startDrag(event, { kind: "ruler", before: projectRef.current, x: event.clientX, time: timeAtClientX(event.clientX), moved: false })}
            >
              {project.loop.enabled ? (
                <div className="absolute inset-y-0 bg-teal-400/20 ring-1 ring-inset ring-teal-300/60" style={{ left: project.loop.start * pps, width: (project.loop.end - project.loop.start) * pps }} />
              ) : null}
              {Array.from({ length: barCount }, (_, index) => (
                <div key={index} className="absolute inset-y-0 border-l border-white/20 pl-1 text-[10px] leading-[30px] text-slate-400" style={{ left: index * bar * pps }}>
                  {index + 1}
                </div>
              ))}
            </div>

            {/* Lanes */}
            <div ref={lanesRef} className="relative" style={{ height: TRACK_H * project.tracks.length }}>
              <div
                className="absolute inset-0"
                style={{
                  backgroundImage: `repeating-linear-gradient(90deg, rgba(255,255,255,0.09) 0 1px, transparent 1px ${bar * pps}px), repeating-linear-gradient(90deg, rgba(255,255,255,0.035) 0 1px, transparent 1px ${beat * pps}px), repeating-linear-gradient(180deg, transparent 0 ${TRACK_H - 1}px, rgba(255,255,255,0.05) ${TRACK_H - 1}px ${TRACK_H}px)`,
                }}
                onPointerDown={(event) => {
                  setSelectedId(null);
                  setSelectedTrackId(null);
                  seekTo(snapTime(projectRef.current, timeAtClientX(event.clientX)));
                }}
              />
              {project.clips.map((clip) => {
                const trackIndex = project.tracks.findIndex((track) => track.id === clip.trackId);
                const track = project.tracks[trackIndex];
                if (!track) return null;
                const left = clip.start * pps;
                const clipWidth = Math.max(4, clip.duration * pps);
                const isSelected = clip.id === selectedId;
                return (
                  <div
                    key={clip.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${clip.name} on ${track.name}`}
                    aria-pressed={isSelected}
                    className={`absolute cursor-grab overflow-hidden rounded-md border active:cursor-grabbing ${isSelected ? "z-10 border-white ring-2 ring-teal-300" : "border-white/20"}`}
                    style={{ left, width: clipWidth, top: trackIndex * TRACK_H + 4, height: TRACK_H - 8, background: `${track.color}22` }}
                    onPointerDown={(event) => {
                      setSelectedId(clip.id);
                      startDrag(event, { kind: "move", clip, before: projectRef.current, x: event.clientX, laneTop: lanesRef.current?.getBoundingClientRect().top ?? 0 });
                    }}
                    onFocus={() => setSelectedId(clip.id)}
                    onDoubleClick={() => {
                      if (clip.midi) setEditingId(clip.id);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && clip.midi) setEditingId(clip.id);
                    }}
                  >
                    {clip.midi ? (
                      <ClipNotes clip={clip} midi={clip.midi} tempo={project.tempo} pps={pps} color={track.color} height={TRACK_H - 8} />
                    ) : (
                      <ClipWave peaks={peaksRef.current.get(clip.bufferId)} offset={clip.offset} duration={clip.duration} pps={pps} color={track.color} height={TRACK_H - 8} version={peaksVersion} />
                    )}
                    <FadeShade clip={clip} pps={pps} height={TRACK_H - 8} />
                    <span className="pointer-events-none absolute left-4 top-0.5 max-w-[85%] truncate text-[10px] font-semibold text-white drop-shadow">{clip.name}</span>
                    <span title="Drag to trim" className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-white/0 hover:bg-white/40" onPointerDown={(event) => { setSelectedId(clip.id); startDrag(event, { kind: "trim-start", clip, before: projectRef.current, x: event.clientX, laneTop: 0 }); }} />
                    <span title="Drag to trim" className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-white/0 hover:bg-white/40" onPointerDown={(event) => { setSelectedId(clip.id); startDrag(event, { kind: "trim-end", clip, before: projectRef.current, x: event.clientX, laneTop: 0 }); }} />
                    <span title="Drag to fade in" className="absolute top-0 h-2.5 w-2.5 -translate-x-1/2 cursor-ew-resize rounded-full border border-white bg-[#06140b]" style={{ left: Math.max(5, clip.fadeIn * pps) }} onPointerDown={(event) => { setSelectedId(clip.id); startDrag(event, { kind: "fade-in", clip, before: projectRef.current, x: event.clientX, laneTop: 0 }); }} />
                    <span title="Drag to fade out" className="absolute top-0 h-2.5 w-2.5 translate-x-1/2 cursor-ew-resize rounded-full border border-white bg-[#06140b]" style={{ right: Math.max(5, clip.fadeOut * pps) }} onPointerDown={(event) => { setSelectedId(clip.id); startDrag(event, { kind: "fade-out", clip, before: projectRef.current, x: event.clientX, laneTop: 0 }); }} />
                  </div>
                );
              })}
            </div>

            {/* Playhead */}
            <div ref={playheadRef} className="pointer-events-none absolute left-0 top-0 z-20 h-full w-px bg-teal-300 shadow-[0_0_8px_#3dff63]" />
          </div>
        </div>
      </div>

      {generateForm ? (
        <GeneratePanel
          initial={generateForm}
          key={`${generateForm.startBar}-${generateForm.bars}`}
          suggestion={suggestion}
          onDetect={detectHarmony}
          onGenerate={generatePart}
          onChoose={chooseVersion}
          onRevise={revisePart}
          onPlay={(bar) => void playFromBar(bar)}
          onClose={() => setGenerateForm(null)}
          customs={project.customInstruments ?? []}
          onDescribe={describeInstrument}
        />
      ) : null}

      {leftoverProduced(project) ? (
        <div role="status" className="flex flex-wrap items-center gap-2 border-t border-white/10 bg-teal-300/[0.06] px-3 py-2 text-sm text-slate-200 sm:px-4">
          <span>This song&apos;s written parts are still here, muted, next to its produced audio.</span>
          <button type="button" onClick={keepProduced} className="rounded-full bg-teal-300 px-3 py-1 text-sm font-semibold text-slate-950 hover:bg-teal-200">
            Keep only the produced audio
          </button>
        </div>
      ) : null}

      {songOpen ? (
        <SongPanel sketch={project.sketch} onStart={startSong} onFullSong={makeFullSong} onProduce={produceAvailable ? produceSong : undefined} onPlay={() => void playFromBar(projectRef.current.sketch?.startBar ?? 1)} onClose={() => setSongOpen(false)} />
      ) : null}

      {remixClipObj ? (
        <RemixPanel
          key={remixClipObj.id}
          clipName={remixClipObj.name}
          clipSeconds={remixClipObj.duration}
          maxSeconds={REMIX_MAX_SECONDS}
          hasLyrics={Boolean(project.lyrics?.trim())}
          onRemix={remixSelected}
          onCancel={cancelRemix}
          onClose={() => setRemixId(null)}
        />
      ) : null}

      {lyricsOpen ? <LyricsPanel lyrics={project.lyrics ?? ""} onChange={(text) => apply((current) => ({ ...current, lyrics: text }))} onClose={() => setLyricsOpen(false)} /> : null}

      {editingClip ? (
        <PianoRoll
          clip={editingClip}
          tempo={project.tempo}
          beatsPerBar={project.beatsPerBar}
          color={editingTrack?.color ?? "#3dff63"}
          getPosition={getPosition}
          onChange={(midi, final) => editMidi(editingClip.id, midi, final)}
          onAudition={audition}
          onClose={() => setEditingId(null)}
          customs={project.customInstruments ?? []}
          onDescribe={describeInstrument}
        />
      ) : null}

      {/* Status bar */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/10 px-4 py-3 text-xs text-slate-400">
        <label className="flex items-center gap-2">
          Master
          <input type="range" min={0} max={1.2} step={0.01} value={masterVolume} onChange={(event) => setMasterVolume(Number(event.target.value))} className="w-24" />
        </label>
        <label className="flex items-center gap-2" title="If your recordings land late, raise this; if early, lower it.">
          Recording latency fix
          <input
            type="number"
            step={1}
            value={latencyMs}
            onChange={(event) => {
              const value = Number(event.target.value) || 0;
              setLatencyMs(value);
              window.localStorage.setItem(LATENCY_KEY, String(value));
            }}
            className="w-16 rounded border border-white/15 bg-black/40 px-1.5 py-0.5 text-white"
          />
          ms
        </label>
        <span>
          {info
            ? `Audio: ${(info.sampleRate / 1000).toFixed(1)} kHz · output latency ${Math.round((info.baseLatency + info.outputLatency) * 1000)} ms`
            : "Audio starts when you press play, record or load audio."}
        </span>
        <span>{project.clips.length} clips · {project.tracks.length} tracks</span>
        {busy ? <span className="text-teal-300">{busy}</span> : null}
        <span className="ml-auto hidden lg:inline">Space play · R record · S cut · L loop · Ctrl+Z undo · drag the ruler to loop · drop audio files on the timeline</span>
      </div>
      <DropZone onFiles={(files, clientX, clientY) => {
        const lanes = lanesRef.current;
        if (!lanes) return void placeFiles(files);
        const rect = lanes.getBoundingClientRect();
        const index = Math.floor((clientY - rect.top) / TRACK_H);
        const track = projectRef.current.tracks[index];
        const inside = clientX >= rect.left && index >= 0 && index < projectRef.current.tracks.length;
        void placeFiles(files, inside ? track?.id : undefined, inside ? timeAtClientX(clientX) : undefined);
      }} />
    </div>
  );
}

/** Lets people drop audio files anywhere on the page; the drop position picks the track and time. */
function DropZone({ onFiles }: { onFiles: (files: FileList, clientX: number, clientY: number) => void }) {
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      onFiles(event.dataTransfer.files, event.clientX, event.clientY);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [onFiles]);
  return null;
}

function ClipWave({ peaks, offset, duration, pps, color, height, version }: { peaks?: Float32Array; offset: number; duration: number; pps: number; color: string; height: number; version: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const width = Math.min(8000, Math.max(4, Math.round(duration * pps)));
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !peaks) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.scale(ratio, ratio);
    context.clearRect(0, 0, width, height);
    context.fillStyle = color;
    const mid = height / 2 + 5;
    const scale = (height - 16) / 2;
    const perPixel = duration / width;
    for (let x = 0; x < width; x += 1) {
      const from = Math.floor((offset + x * perPixel) * 200);
      const to = Math.max(from + 1, Math.floor((offset + (x + 1) * perPixel) * 200));
      let max = 0;
      for (let i = from; i < to && i < peaks.length; i += 1) if (peaks[i] > max) max = peaks[i];
      const h = Math.max(0.5, max * scale);
      context.fillRect(x, mid - h, 1, h * 2);
    }
  }, [peaks, offset, duration, width, height, color, version]);
  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-80" style={{ width: "100%", height }} />;
}

/** A small picture of a MIDI clip's notes, scaled to fit the clip. */
function ClipNotes({ clip, midi, tempo, pps, color, height }: { clip: Clip; midi: MidiData; tempo: number; pps: number; color: string; height: number }) {
  const width = Math.max(4, clip.duration * pps);
  if (midi.notes.length === 0) {
    return <span className="pointer-events-none absolute inset-x-2 bottom-2 truncate text-[10px] text-slate-400">Double-click to add notes</span>;
  }
  const beat = 60 / tempo;
  const pitches = midi.notes.map((note) => note.pitch);
  const low = Math.min(...pitches);
  const high = Math.max(...pitches);
  const span = Math.max(12, high - low + 1);
  const topPitch = high + Math.floor((span - (high - low + 1)) / 2);
  const top = 16;
  const rowH = (height - top - 4) / span;
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0" width={width} height={height}>
      {midi.notes.map((note, index) => {
        const x = (note.start * beat - clip.offset) * pps;
        const w = Math.max(2, note.length * beat * pps - 1);
        if (x + w < 0 || x > width) return null;
        return <rect key={index} x={x} y={top + (topPitch - note.pitch) * rowH} width={w} height={Math.max(2, rowH - 0.5)} rx={1} fill={color} opacity={0.5 + 0.5 * (note.velocity / 127)} />;
      })}
    </svg>
  );
}

function FadeShade({ clip, pps, height }: { clip: Clip; pps: number; height: number }) {
  const width = clip.duration * pps;
  const fi = clip.fadeIn * pps;
  const fo = clip.fadeOut * pps;
  if (fi <= 0 && fo <= 0) return null;
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0" width={width} height={height}>
      {fi > 0 ? <polygon points={`0,0 ${fi},0 0,${height}`} fill="rgba(0,0,0,0.55)" /> : null}
      {fi > 0 ? <line x1={0} y1={height} x2={fi} y2={0} stroke="white" strokeWidth={1} /> : null}
      {fo > 0 ? <polygon points={`${width},0 ${width - fo},0 ${width},${height}`} fill="rgba(0,0,0,0.55)" /> : null}
      {fo > 0 ? <line x1={width - fo} y1={0} x2={width} y2={height} stroke="white" strokeWidth={1} /> : null}
    </svg>
  );
}

function ToolButton({ label, onClick, children, active = false, disabled = false, danger = false }: { label: string; onClick: () => void; children: React.ReactNode; active?: boolean; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-9 w-9 items-center justify-center rounded-lg border disabled:opacity-35 ${active ? (danger ? "border-red-400 bg-red-500 text-white shadow-[0_0_14px_rgba(239,68,68,0.7)]" : "border-teal-300 bg-teal-300 text-slate-950 shadow-[0_0_14px_rgba(61,255,99,0.6)]") : danger ? "border-white/15 bg-white/5 text-red-400 hover:bg-white/10" : "border-white/15 bg-white/5 text-white hover:bg-white/10"}`}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">{children}</svg>
    </button>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`rounded-full border px-3 py-1.5 text-xs font-medium ${on ? "border-teal-300 bg-teal-300/15 text-teal-200" : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"}`}>
      {children}
    </button>
  );
}

function SmallToggle({ on, onClick, label, tone, children }: { on: boolean; onClick: () => void; label: string; tone: "amber" | "teal" | "red"; children: React.ReactNode }) {
  const onClass = tone === "amber" ? "border-amber-300 bg-amber-300 text-slate-950" : tone === "teal" ? "border-teal-300 bg-teal-300 text-slate-950" : "border-red-400 bg-red-500 text-white";
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={on} onClick={onClick} className={`flex h-6 w-6 items-center justify-center rounded border text-[10px] font-bold ${on ? onClass : "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10"}`}>
      {children}
    </button>
  );
}

function formatPosition(project: Project, seconds: number) {
  const bar = barLength(project);
  const beat = beatLength(project);
  const barNumber = Math.floor(seconds / bar) + 1;
  const beatNumber = Math.floor((seconds % bar) / beat + 1e-6) + 1;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return `${barNumber}.${beatNumber} · ${minutes}:${rest.toFixed(3).padStart(6, "0")}`;
}

function SplitProgress({ status, onCancel }: { status: SplitStatus; onCancel: () => void }) {
  const mb = (bytes: number) => Math.round(bytes / 1_000_000);
  let label = "Preparing the audio…";
  let fraction: number | null = null;
  if (status.phase === "download") {
    label = `Downloading the stem model (first time only): ${mb(status.loaded)} of ${status.total ? mb(status.total) : `about ${MODEL_MB}`} MB`;
    fraction = status.total ? status.loaded / status.total : null;
  } else if (status.phase === "loading") label = "Loading the stem model…";
  else if (status.phase === "preparing") label = "Starting the stem model…";
  else if (status.phase === "separating") {
    const where = status.backend === "webgpu" ? " on your graphics card" : status.backend === "wasm" ? " on your processor (this can take a few minutes)" : "";
    label = status.total ? `Splitting into stems${where}: part ${status.done} of ${status.total}` : `Splitting into stems${where}…`;
    fraction = status.total ? status.done / status.total : null;
  } else if (status.phase === "uploading") {
    label = `Uploading the clip to the stem studio: ${mb(status.loaded)} of ${mb(status.total)} MB`;
    fraction = status.total ? status.loaded / status.total : null;
  } else if (status.phase === "cloud") {
    const clock = `${Math.floor(status.seconds / 60)}:${String(status.seconds % 60).padStart(2, "0")}`;
    label =
      status.state === "initializing"
        ? `Starting the stem studio, can take a few minutes (${clock})`
        : status.state === "generating"
          ? `Splitting into stems on a cloud GPU (${clock})`
          : `Waiting for the stem studio (${clock})`;
  } else if (status.phase === "fetching") label = "Bringing the stems into your studio…";
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-white/10 bg-teal-300/5 px-3 py-2 text-sm sm:px-4" role="status" aria-live="polite">
      <span className="text-teal-100">{label}</span>
      <div className="h-1.5 min-w-[8rem] flex-1 overflow-hidden rounded-full bg-white/10">
        <div className={`h-full rounded-full bg-teal-300 transition-[width] ${fraction === null ? "w-full animate-pulse opacity-50" : ""}`} style={fraction === null ? undefined : { width: `${Math.max(2, fraction * 100)}%` }} />
      </div>
      <button type="button" onClick={onCancel} className="rounded-full border border-white/15 px-3 py-1 text-xs text-white hover:bg-white/10">Cancel</button>
    </div>
  );
}
