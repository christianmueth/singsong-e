"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type SongSection = {
  section: string;
  lyrics: string;
};

type ArrangementSection = {
  section: string;
  bars: number;
  notes: string;
};

type SongDraft = {
  title: string;
  genre: string;
  mood: string;
  bpm: number;
  keySignature: string;
  hook: string;
  sonicPalette: string[];
  lyricsSections: SongSection[];
  arrangementSections: ArrangementSection[];
  productionChecklist: string[];
  mixChecklist: string[];
  artworkDirection: string;
};

type AudioMarker = {
  id: string;
  label: string;
  seconds: number;
};

type StemTrack = {
  id: string;
  name: string;
  objectUrl: string;
  buffer: AudioBuffer;
  duration: number;
  gain: number;
  muted: boolean;
  solo: boolean;
};

type StemTrackSnapshot = {
  id: string;
  name: string;
  gain: number;
  muted: boolean;
  solo: boolean;
};

type PersistedStudioProject = {
  id: string;
  name: string;
  savedAt: string;
  songType: string;
  creativeDirection: string;
  draft: SongDraft;
  editor: {
    audioFileName: string | null;
    clipStart: number;
    clipEnd: number;
    fadeInSeconds: number;
    fadeOutSeconds: number;
    gain: number;
    playbackRate: number;
    demoAudioLength?: DemoAudioLength;
    demoVariation?: DemoVariation;
    markers: AudioMarker[];
    stemTracks: StemTrackSnapshot[];
  };
};

type PremiumMusicStudioProps = {
  isPremium: boolean;
};

type SongStudioResponse = {
  ok: boolean;
  draft?: SongDraft;
  error?: string;
};

type MusicProjectsResponse = {
  ok: boolean;
  projects?: PersistedStudioProject[];
  project?: PersistedStudioProject;
  error?: string;
};

type MusicGenerateResponse = {
  ok: boolean;
  provider?: string | null;
  audioUrl?: string | null;
  audioBase64?: string | null;
  mimeType?: string | null;
  seed?: number;
  error?: string;
  code?: string;
};

type DemoAudioPreset = {
  bpm: number;
  rootFrequency: number;
  isMinor: boolean;
  durationSeconds: number;
  seed: number;
  padType: OscillatorType;
  bassType: OscillatorType;
  leadType: OscillatorType;
  chordProgression: number[][];
  kickPattern: number[];
  snarePattern: number[];
  hatPattern: number[];
  bassPattern: number[];
  leadPattern: number[];
  padGain: number;
  bassGain: number;
  leadGain: number;
  hatGain: number;
  snareGain: number;
  textureGain: number;
  padFilter: number;
  leadFilter: number;
};

type DemoAudioLength = "teaser" | "single" | "extended" | "cinematic";

type DemoVariation = "focused" | "wide";

const emptyDraft: SongDraft = {
  title: "",
  genre: "",
  mood: "",
  bpm: 110,
  keySignature: "C major",
  hook: "",
  sonicPalette: [],
  lyricsSections: [
    { section: "Verse 1", lyrics: "" },
    { section: "Chorus", lyrics: "" },
  ],
  arrangementSections: [
    { section: "Intro", bars: 8, notes: "" },
    { section: "Verse", bars: 16, notes: "" },
  ],
  productionChecklist: [],
  mixChecklist: [],
  artworkDirection: "",
};

const STUDIO_SESSION_STORAGE_KEY = "singsong-e:studio-session";
const STUDIO_PROJECTS_STORAGE_KEY = "singsong-e:studio-projects";
const DEFAULT_DEMO_AUDIO_LENGTH: DemoAudioLength = "single";
const DEFAULT_DEMO_VARIATION: DemoVariation = "focused";

const DEMO_AUDIO_LENGTH_OPTIONS: Array<{ value: DemoAudioLength; label: string }> = [
  { value: "teaser", label: "Teaser - about 12s" },
  { value: "single", label: "Single cut - about 24s" },
  { value: "extended", label: "Extended - about 40s" },
  { value: "cinematic", label: "Cinematic - about 56s" },
];

const DEMO_VARIATION_OPTIONS: Array<{ value: DemoVariation; label: string }> = [
  { value: "focused", label: "Focused variation" },
  { value: "wide", label: "Wide variation" },
];

export default function PremiumMusicStudio({ isPremium }: PremiumMusicStudioProps) {
  const [songType, setSongType] = useState("");
  const [creativeDirection, setCreativeDirection] = useState("");
  const [draft, setDraft] = useState<SongDraft>(emptyDraft);
  const [generating, setGenerating] = useState(false);
  const [audioFileName, setAudioFileName] = useState<string | null>(null);
  const [audioObjectUrl, setAudioObjectUrl] = useState<string | null>(null);
  const [audioDuration, setAudioDuration] = useState(0);
  const [clipStart, setClipStart] = useState(0);
  const [clipEnd, setClipEnd] = useState(0);
  const [fadeInSeconds, setFadeInSeconds] = useState(0);
  const [fadeOutSeconds, setFadeOutSeconds] = useState(0);
  const [gain, setGain] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [markers, setMarkers] = useState<AudioMarker[]>([]);
  const [renderingAudio, setRenderingAudio] = useState(false);
  const [sourceAudioBuffer, setSourceAudioBuffer] = useState<AudioBuffer | null>(null);
  const [stemTracks, setStemTracks] = useState<StemTrack[]>([]);
  const [savedProjects, setSavedProjects] = useState<PersistedStudioProject[]>([]);
  const [cloudProjects, setCloudProjects] = useState<PersistedStudioProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [sessionHydrated, setSessionHydrated] = useState(false);
  const [cloudAvailable, setCloudAvailable] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [generatingDemoAudio, setGeneratingDemoAudio] = useState(false);
  const [demoAudioLength, setDemoAudioLength] = useState<DemoAudioLength>(DEFAULT_DEMO_AUDIO_LENGTH);
  const [demoVariation, setDemoVariation] = useState<DemoVariation>(DEFAULT_DEMO_VARIATION);
  const [lastDemoSeed, setLastDemoSeed] = useState(() => createRandomSeed());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stemInputRef = useRef<HTMLInputElement | null>(null);
  const stemTracksRef = useRef<StemTrack[]>([]);

  useEffect(() => {
    stemTracksRef.current = stemTracks;
  }, [stemTracks]);

  useEffect(() => {
    return () => {
      if (audioObjectUrl) {
        URL.revokeObjectURL(audioObjectUrl);
      }
      stemTracksRef.current.forEach((track) => URL.revokeObjectURL(track.objectUrl));
    };
  }, [audioObjectUrl]);

  const canGenerate = songType.trim().length > 0;
  const clipLength = useMemo(() => Math.max(0, clipEnd - clipStart), [clipEnd, clipStart]);
  const premiumLabel = isPremium ? "Premium editing unlocked" : "Premium-style editor";
  const waveformPeaks = useMemo(() => sourceAudioBuffer ? sampleWaveform(sourceAudioBuffer, 160) : [], [sourceAudioBuffer]);

  useEffect(() => {
    const storedProjects = readStoredProjects();
    setSavedProjects(storedProjects);

    const storedSession = readStoredProject(STUDIO_SESSION_STORAGE_KEY);
    if (storedSession) {
      applyProjectSnapshot(storedSession);
      setActiveProjectId(storedSession.id);
    }

    void loadCloudProjects();

    setSessionHydrated(true);
  }, []);

  useEffect(() => {
    if (!sessionHydrated) return;
    writeStoredProject(STUDIO_SESSION_STORAGE_KEY, buildProjectSnapshot(activeProjectId || `session-${Date.now()}`));
  }, [activeProjectId, clipEnd, clipStart, creativeDirection, demoAudioLength, demoVariation, draft, fadeInSeconds, fadeOutSeconds, gain, markers, playbackRate, sessionHydrated, songType, audioFileName, stemTracks]);

  function buildProjectSnapshot(projectId: string) {
    return buildProjectSnapshotFactory({
      activeProjectId: projectId,
      songType,
      creativeDirection,
      draft,
      audioFileName,
      clipStart,
      clipEnd,
      fadeInSeconds,
      fadeOutSeconds,
      gain,
      playbackRate,
      demoAudioLength,
      demoVariation,
      markers,
      stemTracks: stemTracks.map((track) => ({
        id: track.id,
        name: track.name,
        gain: track.gain,
        muted: track.muted,
        solo: track.solo,
      })),
    });
  }

  function applyProjectSnapshot(project: PersistedStudioProject) {
    setSongType(project.songType);
    setCreativeDirection(project.creativeDirection);
    setDraft(project.draft);
    setAudioFileName(project.editor.audioFileName);
    setClipStart(project.editor.clipStart);
    setClipEnd(project.editor.clipEnd);
    setFadeInSeconds(project.editor.fadeInSeconds);
    setFadeOutSeconds(project.editor.fadeOutSeconds);
    setGain(project.editor.gain);
    setPlaybackRate(project.editor.playbackRate);
    setMarkers(project.editor.markers);
    setDemoAudioLength(project.editor.demoAudioLength || DEFAULT_DEMO_AUDIO_LENGTH);
    setDemoVariation(project.editor.demoVariation || DEFAULT_DEMO_VARIATION);
    setStemTracks([]);
  }

  async function loadCloudProjects() {
    try {
      const response = await fetch("/api/workspace/music-projects", { cache: "no-store" });
      const data = (await safeJson(response)) as MusicProjectsResponse | null;
      if (!response.ok || !data?.ok || !Array.isArray(data.projects)) {
        setCloudAvailable(false);
        return;
      }
      setCloudProjects(data.projects);
      setCloudAvailable(true);
    } catch {
      setCloudAvailable(false);
    }
  }

  async function persistCloudProject(project: PersistedStudioProject) {
    try {
      setCloudSyncing(true);
      const response = await fetch("/api/workspace/music-projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project }),
      });
      const data = (await safeJson(response)) as MusicProjectsResponse | null;
      if (!response.ok || !data?.ok || !data.project) {
        if (response.status === 401) {
          setCloudAvailable(false);
          return;
        }
        throw new Error(data?.error || "Cloud save failed.");
      }
      setCloudProjects((current) => [data.project!, ...current.filter((item) => item.id !== data.project!.id)]);
      setCloudAvailable(true);
    } catch {
      // Keep local save as the durable fallback.
    } finally {
      setCloudSyncing(false);
    }
  }

  async function deleteCloudProject(projectId: string) {
    try {
      const response = await fetch("/api/workspace/music-projects", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      if (!response.ok && response.status !== 401) {
        const data = (await safeJson(response)) as MusicProjectsResponse | null;
        throw new Error(data?.error || "Cloud delete failed.");
      }
      if (response.ok) {
        setCloudProjects((current) => current.filter((project) => project.id !== projectId));
      }
    } catch {
      // Local delete should still succeed.
    }
  }

  function updateStemTrack(trackId: string, patch: Partial<Pick<StemTrack, "gain" | "muted" | "solo">>) {
    setStemTracks((current) => current.map((track) => track.id === trackId ? { ...track, ...patch } : track));
  }

  function removeStemTrack(trackId: string) {
    setStemTracks((current) => {
      const nextTracks = current.filter((track) => track.id !== trackId);
      const removedTrack = current.find((track) => track.id === trackId);
      if (removedTrack) {
        URL.revokeObjectURL(removedTrack.objectUrl);
      }
      return nextTracks;
    });
  }

  async function handleGenerateSong() {
    if (!canGenerate || generating) return;

    setGenerating(true);
    try {
      const response = await fetch("/api/workspace/song-studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          songType,
          creativeDirection,
        }),
      });

      const data = (await safeJson(response)) as SongStudioResponse | null;
      if (!response.ok || !data?.ok || !data.draft) {
        throw new Error(data?.error || "Song generation is unavailable right now.");
      }

      setDraft(data.draft);
      setActiveProjectId(null);
      toast.success("Song draft generated.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Song generation is unavailable right now.");
    } finally {
      setGenerating(false);
    }
  }

  async function handleAudioUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    const nextUrl = URL.createObjectURL(file);
    if (audioObjectUrl) {
      URL.revokeObjectURL(audioObjectUrl);
    }

    setAudioObjectUrl(nextUrl);
    setAudioFileName(file.name);

    try {
      const decodedBuffer = await decodeAudioFile(file);

      setSourceAudioBuffer(decodedBuffer);
      setAudioDuration(decodedBuffer.duration);
      setClipStart(0);
      setClipEnd(decodedBuffer.duration);
      setMarkers([]);
    } catch (error) {
      setSourceAudioBuffer(null);
      setAudioDuration(0);
      setClipStart(0);
      setClipEnd(0);
      toast.error(error instanceof Error ? error.message : "We couldn't open that audio file.");
    }
  }

  async function handleStemUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(event.target.files || []);
    if (!fileList.length) return;

    try {
      const nextTracks: StemTrack[] = [];
      for (const file of fileList) {
        const buffer = await decodeAudioFile(file);
        nextTracks.push({
          id: `stem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name,
          objectUrl: URL.createObjectURL(file),
          buffer,
          duration: buffer.duration,
          gain: 1,
          muted: false,
          solo: false,
        });
      }

      setStemTracks((current) => [...current, ...nextTracks]);
      toast.success(nextTracks.length === 1 ? "Stem added." : `${nextTracks.length} stems added.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "We couldn't open those stem files.");
    } finally {
      event.target.value = "";
    }
  }

  async function loadGeneratedAudioBlob(blob: Blob, fileName: string) {
    const nextUrl = URL.createObjectURL(blob);
    if (audioObjectUrl) {
      URL.revokeObjectURL(audioObjectUrl);
    }

    const decodedBuffer = await decodeAudioArrayBuffer(await blob.arrayBuffer());
    setAudioObjectUrl(nextUrl);
    setAudioFileName(fileName);
    setSourceAudioBuffer(decodedBuffer);
    setAudioDuration(decodedBuffer.duration);
    setClipStart(0);
    setClipEnd(decodedBuffer.duration);
    setMarkers(buildDemoMarkers(decodedBuffer.duration, draft.arrangementSections));
  }

  async function tryProviderGeneratedAudio(seed: number, durationSeconds: number) {
    const response = await fetch("/api/workspace/music-generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        songType,
        creativeDirection,
        mood: draft.mood || songType,
        bpm: draft.bpm,
        keySignature: draft.keySignature,
        durationSeconds,
        seed,
      }),
    });

    const data = (await safeJson(response)) as MusicGenerateResponse | null;
    if (!response.ok || !data?.ok) {
      if (data?.code === "NOT_CONFIGURED") {
        return false;
      }
      throw new Error(data?.error || "Real music generation failed.");
    }

    let blob: Blob | null = null;
    if (data.audioBase64) {
      blob = base64ToAudioBlob(data.audioBase64, data.mimeType || "audio/wav");
    } else if (data.audioUrl) {
      const audioResponse = await fetch(data.audioUrl);
      if (!audioResponse.ok) {
        throw new Error("The generated audio file could not be downloaded.");
      }
      blob = await audioResponse.blob();
    }

    if (!blob) {
      throw new Error("The music provider returned no playable audio.");
    }

    const providerLabel = typeof data.provider === "string" && data.provider ? data.provider : "ai";
    const extension = mimeTypeToExtension(blob.type || data.mimeType || "audio/wav");
    await loadGeneratedAudioBlob(blob, `${slugify(draft.title || songType || "song")}-${providerLabel}-${seed}.${extension}`);
    toast.success("AI-generated audio loaded into the editor.");
    return true;
  }

  async function autogenerateDemoAudio(nextSeed = createRandomSeed()) {
    if (generatingDemoAudio) return;

    setGeneratingDemoAudio(true);
    setLastDemoSeed(nextSeed);
    try {
      const preset = buildDemoAudioPreset({
        bpm: draft.bpm,
        songType,
        mood: draft.mood || songType,
        keySignature: draft.keySignature,
        creativeDirection,
        arrangementSections: draft.arrangementSections,
        length: demoAudioLength,
        variation: demoVariation,
        seed: nextSeed,
      });

      try {
        const usedProvider = await tryProviderGeneratedAudio(nextSeed, Math.round(preset.durationSeconds));
        if (usedProvider) {
          return;
        }
        toast.message("Real music generation is not configured here yet, so the studio built a synthetic preview instead.");
      } catch (providerError) {
        toast.message(providerError instanceof Error ? `${providerError.message} Falling back to the built-in preview synth.` : "Music provider failed. Falling back to the built-in preview synth.");
      }

      const demoBuffer = await renderDemoAudioBuffer(preset);
      const demoBlob = audioBufferToWavBlob(demoBuffer);
      await loadGeneratedAudioBlob(demoBlob, `${slugify(draft.title || songType || "song")}-demo-${nextSeed}.wav`);
      setMarkers(buildDemoMarkers(demoBuffer.duration, draft.arrangementSections));
      toast.success("Demo audio generated and loaded into the editor.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "We couldn't autogenerate demo audio right now.");
    } finally {
      setGeneratingDemoAudio(false);
    }
  }

  function saveProject() {
    const nextProject = buildProjectSnapshot(activeProjectId || `project-${Date.now()}`);
    const nextProjects = [
      nextProject,
      ...savedProjects.filter((project) => project.id !== nextProject.id),
    ].sort((left, right) => new Date(right.savedAt).getTime() - new Date(left.savedAt).getTime());

    setSavedProjects(nextProjects);
    setActiveProjectId(nextProject.id);
    writeStoredProjects(nextProjects);
    void persistCloudProject(nextProject);
    toast.success("Project saved in this browser.");
  }

  function loadProject(projectId: string) {
    const project = savedProjects.find((item) => item.id === projectId);
    if (!project) return;

    applyProjectSnapshot(project);
    setActiveProjectId(project.id);
    setSourceAudioBuffer(null);
    setAudioObjectUrl((currentUrl) => {
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      return null;
    });
    setAudioDuration(0);
    toast.success("Project loaded. Re-import audio if you want to continue waveform edits.");
  }

  function loadCloudProject(projectId: string) {
    const project = cloudProjects.find((item) => item.id === projectId);
    if (!project) return;
    applyProjectSnapshot(project);
    setActiveProjectId(project.id);
    setSourceAudioBuffer(null);
    setAudioDuration(0);
    setAudioObjectUrl((currentUrl) => {
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      return null;
    });
    toast.success("Cloud project loaded. Re-import audio and stems to continue editing media.");
  }

  function deleteProject(projectId: string) {
    const nextProjects = savedProjects.filter((project) => project.id !== projectId);
    setSavedProjects(nextProjects);
    writeStoredProjects(nextProjects);
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
    }
    void deleteCloudProject(projectId);
    toast.success("Saved project removed.");
  }

  function resetStudio() {
    setSongType("");
    setCreativeDirection("");
    setDraft(emptyDraft);
    setAudioFileName(null);
    setClipStart(0);
    setClipEnd(0);
    setFadeInSeconds(0);
    setFadeOutSeconds(0);
    setGain(1);
    setPlaybackRate(1);
    setMarkers([]);
    setDemoAudioLength(DEFAULT_DEMO_AUDIO_LENGTH);
    setDemoVariation(DEFAULT_DEMO_VARIATION);
    stemTracks.forEach((track) => URL.revokeObjectURL(track.objectUrl));
    setStemTracks([]);
    setActiveProjectId(null);
    setSourceAudioBuffer(null);
    setAudioDuration(0);
    setAudioObjectUrl((currentUrl) => {
      if (currentUrl) URL.revokeObjectURL(currentUrl);
      return null;
    });
  }

  function updateLyricsSection(index: number, field: keyof SongSection, value: string) {
    setDraft((current) => ({
      ...current,
      lyricsSections: current.lyricsSections.map((section, sectionIndex) => sectionIndex === index ? { ...section, [field]: value } : section),
    }));
  }

  function updateArrangementSection(index: number, field: keyof ArrangementSection, value: string | number) {
    setDraft((current) => ({
      ...current,
      arrangementSections: current.arrangementSections.map((section, sectionIndex) => sectionIndex === index ? { ...section, [field]: value } : section),
    }));
  }

  function updateListField(field: "productionChecklist" | "mixChecklist" | "sonicPalette", value: string) {
    setDraft((current) => ({
      ...current,
      [field]: value.split("\n").map((item) => item.trim()).filter(Boolean),
    }));
  }

  function addMarker() {
    const seconds = Number((clipStart + clipLength / 2).toFixed(2));
    setMarkers((current) => [
      ...current,
      {
        id: `marker-${Date.now()}-${current.length}`,
        label: `Cue ${current.length + 1}`,
        seconds,
      },
    ]);
  }

  function updateMarker(id: string, field: "label" | "seconds", value: string) {
    setMarkers((current) => current.map((marker) => {
      if (marker.id !== id) return marker;
      return {
        ...marker,
        [field]: field === "seconds" ? clampNumber(Number(value), clipStart, clipEnd || audioDuration) : value,
      };
    }));
  }

  function removeMarker(id: string) {
    setMarkers((current) => current.filter((marker) => marker.id !== id));
  }

  function downloadLyrics() {
    const content = draft.lyricsSections
      .map((section) => `${section.section}\n${section.lyrics.trim()}`.trim())
      .join("\n\n");
    triggerTextDownload(content || draft.hook || "", `${slugify(draft.title || songType || "song")}-lyrics.txt`, "text/plain;charset=utf-8");
  }

  function downloadProjectBrief() {
    const lines = [
      `${draft.title || "Untitled song"}`,
      `Genre: ${draft.genre || songType || "Not set"}`,
      `Mood: ${draft.mood || "Not set"}`,
      `Tempo: ${draft.bpm || 0} BPM`,
      `Key: ${draft.keySignature || "Not set"}`,
      "",
      "Hook",
      draft.hook || "",
      "",
      "Sonic palette",
      ...(draft.sonicPalette.length ? draft.sonicPalette.map((item) => `- ${item}`) : ["- None yet"]),
      "",
      "Arrangement",
      ...draft.arrangementSections.map((section) => `- ${section.section}: ${section.bars} bars. ${section.notes}`.trim()),
      "",
      "Production checklist",
      ...(draft.productionChecklist.length ? draft.productionChecklist.map((item) => `- ${item}`) : ["- None yet"]),
      "",
      "Mix checklist",
      ...(draft.mixChecklist.length ? draft.mixChecklist.map((item) => `- ${item}`) : ["- None yet"]),
      "",
      "Artwork direction",
      draft.artworkDirection || "",
      "",
      "Audio markers",
      ...(markers.length ? markers.map((marker) => `- ${formatSeconds(marker.seconds)} ${marker.label}`) : ["- None yet"]),
    ];

    triggerTextDownload(lines.join("\n"), `${slugify(draft.title || songType || "song")}-project-brief.md`, "text/markdown;charset=utf-8");
  }

  async function renderEditedAudio() {
    if ((!sourceAudioBuffer && !stemTracks.length) || renderingAudio) {
      if (!sourceAudioBuffer && !stemTracks.length) {
        toast.error("Upload a music file or stems before exporting audio.");
      }
      return;
    }

    setRenderingAudio(true);
    try {
      const primaryDuration = sourceAudioBuffer?.duration || Math.max(...stemTracks.map((track) => track.duration), 0);
      const start = clampNumber(clipStart, 0, primaryDuration);
      const end = clampNumber(clipEnd || primaryDuration, start, primaryDuration);
      const segmentLength = Math.max(0.1, end - start);
      const sampleRate = sourceAudioBuffer?.sampleRate || stemTracks[0]?.buffer.sampleRate || 44100;
      const channelCount = Math.max(sourceAudioBuffer?.numberOfChannels || 0, ...stemTracks.map((track) => track.buffer.numberOfChannels), 1);
      const outputDuration = Math.max(0.1, segmentLength / Math.max(0.25, playbackRate));
      const frameCount = Math.max(1, Math.ceil(outputDuration * sampleRate));
      const offline = new OfflineAudioContext(channelCount, frameCount, sampleRate);

      const safeFadeIn = Math.min(fadeInSeconds, outputDuration / 2);
      const safeFadeOut = Math.min(fadeOutSeconds, outputDuration / 2);

      const soloTracks = stemTracks.filter((track) => track.solo && !track.muted);
      const tracksToRender = soloTracks.length ? soloTracks : stemTracks.filter((track) => !track.muted);

      if (sourceAudioBuffer) {
        const source = offline.createBufferSource();
        source.buffer = sourceAudioBuffer;
        source.playbackRate.value = playbackRate;

        const gainNode = offline.createGain();
        gainNode.gain.setValueAtTime(0, 0);
        gainNode.gain.linearRampToValueAtTime(gain, safeFadeIn);
        gainNode.gain.setValueAtTime(gain, Math.max(safeFadeIn, outputDuration - safeFadeOut));
        gainNode.gain.linearRampToValueAtTime(0, outputDuration);
        source.connect(gainNode);
        gainNode.connect(offline.destination);
        source.start(0, start, segmentLength);
      }

      for (const track of tracksToRender) {
        const source = offline.createBufferSource();
        source.buffer = track.buffer;
        source.playbackRate.value = playbackRate;
        const trackGain = offline.createGain();
        trackGain.gain.value = track.gain;
        source.connect(trackGain);
        trackGain.connect(offline.destination);
        source.start(0, start, Math.min(segmentLength, Math.max(0.1, track.duration - start)));
      }

      const rendered = await offline.startRendering();
      const wavBlob = audioBufferToWavBlob(rendered);
      triggerBlobDownload(wavBlob, `${slugify(draft.title || audioFileName || songType || "song")}-edit.wav`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "We couldn't render the edited audio.");
    } finally {
      setRenderingAudio(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="ai-card rounded-[1.75rem] border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">Simplified studio</p>
            <h1 className="text-3xl font-semibold tracking-tight text-slate-950">Generate a song idea, edit the session, and export from one screen.</h1>
            <p className="text-sm leading-7 text-slate-600">
              Type the kind of song you want, generate an original draft, edit lyrics and production notes, then trim and download your music from the same premium-style workspace.
            </p>
          </div>

          <div className="rounded-3xl border border-teal-100 bg-teal-50/70 px-4 py-3 text-sm text-teal-950">
            <p className="font-semibold">{premiumLabel}</p>
            <p className="mt-1 text-teal-800">
              {isPremium ? "Advanced editing is active on this account." : "Core editing is available now. Premium accounts keep the same studio with billing controls and faster workflow access."}
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-4 rounded-3xl border border-slate-200 bg-slate-50 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-sm font-medium text-slate-900">Project memory</p>
            <p className="mt-1 text-xs leading-6 text-slate-500">Your current studio session auto-saves in this browser. Use Save project to pin a version you can reload later.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={saveProject} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100">Save project</button>
            <button type="button" onClick={resetStudio} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100">New project</button>
                <a href="/app/workspace/timeline" className="rounded-full bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700">Multitrack timeline (beta)</a>
          </div>
        </div>

        {savedProjects.length ? (
          <div className="mt-4 flex flex-wrap gap-3">
            {savedProjects.map((project) => {
              const isActive = project.id === activeProjectId;
              return (
                <div key={project.id} className={isActive ? "min-w-[220px] rounded-3xl border border-slate-900 bg-slate-900 p-4 text-white" : "min-w-[220px] rounded-3xl border border-slate-200 bg-white p-4 text-slate-900"}>
                  <p className="text-sm font-semibold">{project.name}</p>
                  <p className={isActive ? "mt-1 text-xs text-slate-300" : "mt-1 text-xs text-slate-500"}>{new Date(project.savedAt).toLocaleString()}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => loadProject(project.id)} className={isActive ? "rounded-full border border-white/30 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10" : "rounded-full border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50"}>Load</button>
                    <button type="button" onClick={() => deleteProject(project.id)} className={isActive ? "rounded-full border border-rose-300/40 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-400/10" : "rounded-full border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"}>Delete</button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {cloudAvailable && cloudProjects.length ? (
          <div className="mt-4">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Cloud projects</p>
            <div className="mt-3 flex flex-wrap gap-3">
              {cloudProjects.map((project) => (
                <div key={project.id} className="min-w-[220px] rounded-3xl border border-teal-100 bg-teal-50/60 p-4 text-slate-900">
                  <p className="text-sm font-semibold">{project.name}</p>
                  <p className="mt-1 text-xs text-slate-500">{new Date(project.savedAt).toLocaleString()}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => loadCloudProject(project.id)} className="rounded-full border border-teal-200 px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-white">Load</button>
                    <button type="button" onClick={() => void deleteCloudProject(project.id)} className="rounded-full border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50">Delete</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <section className="grid gap-6 xl:grid-cols-[0.92fr_1.08fr]">
        <div className="space-y-6">
          <div className="ai-card rounded-[1.75rem] border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Autogenerate</p>
            <div className="mt-4 space-y-4">
              <label className="block text-sm font-medium text-slate-800">
                Type of song
                <input
                  value={songType}
                  onChange={(event) => setSongType(event.target.value)}
                  placeholder="For example: moody synth-pop breakup anthem"
                  className="mt-2 w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900"
                />
              </label>

              <label className="block text-sm font-medium text-slate-800">
                Creative direction
                <textarea
                  value={creativeDirection}
                  onChange={(event) => setCreativeDirection(event.target.value)}
                  placeholder="Add references, lyrical themes, production goals, or energy notes."
                  className="mt-2 min-h-[140px] w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900"
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-slate-800">
                  Demo audio length
                  <select
                    value={demoAudioLength}
                    onChange={(event) => setDemoAudioLength(event.target.value as DemoAudioLength)}
                    className="mt-2 w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900"
                  >
                    {DEMO_AUDIO_LENGTH_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>

                <label className="block text-sm font-medium text-slate-800">
                  Variation range
                  <select
                    value={demoVariation}
                    onChange={(event) => setDemoVariation(event.target.value as DemoVariation)}
                    className="mt-2 w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900"
                  >
                    {DEMO_VARIATION_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <button
                type="button"
                onClick={() => void handleGenerateSong()}
                disabled={!canGenerate || generating}
                className="inline-flex rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
              >
                {generating ? "Generating..." : "Generate song draft"}
              </button>
              <button
                type="button"
                onClick={() => void autogenerateDemoAudio()}
                disabled={generatingDemoAudio}
                className="inline-flex rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100 disabled:opacity-60"
              >
                {generatingDemoAudio ? "Building demo audio..." : "Autogenerate demo audio"}
              </button>
              <button
                type="button"
                onClick={() => void autogenerateDemoAudio(createRandomSeed())}
                disabled={generatingDemoAudio || !canGenerate}
                className="inline-flex rounded-full border border-teal-200 bg-teal-50 px-4 py-2 text-sm font-medium text-teal-900 hover:bg-teal-100 disabled:opacity-60"
              >
                {generatingDemoAudio ? "Generating variation..." : "Regenerate variation"}
              </button>
              <p className="text-xs leading-6 text-slate-500">This creates a synthetic preview from the current song brief. Length changes the rendered excerpt, and variation widens chord, drum, and melody choices so prompts land less uniformly.</p>
            </div>
          </div>

          <div className="ai-card rounded-[1.75rem] border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Audio editor</p>
                <p className="mt-2 text-sm text-slate-700">Upload a track, trim it, set fades, mark sections, and render a downloadable WAV.</p>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-full border border-teal-200 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-teal-50"
              >
                Import audio
              </button>
              <button
                type="button"
                onClick={() => stemInputRef.current?.click()}
                className="rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100"
              >
                Add stems
              </button>
            </div>

            <input ref={fileInputRef} type="file" accept="audio/*" onChange={(event) => void handleAudioUpload(event)} className="hidden" />
            <input ref={stemInputRef} type="file" accept="audio/*" multiple onChange={(event) => void handleStemUpload(event)} className="hidden" />

            <div className="mt-4 space-y-4">
              {audioObjectUrl ? (
                <div className="space-y-3">
                  <audio controls src={audioObjectUrl} className="w-full" />
                  <p className="text-xs text-slate-500">Use uploaded audio or generated demo audio here. The autogen demo becomes the active source track automatically.</p>
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-teal-200 bg-white/70 px-4 py-5 text-sm text-slate-500">
                  No source track loaded yet. Generate a demo or import your own audio.
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <StatCard label="Source file" value={audioFileName || "None"} />
                <StatCard label="Clip length" value={clipLength ? `${formatSeconds(clipLength)}` : "0:00"} />
              </div>

              {sourceAudioBuffer ? (
                <WaveformEditor
                  duration={audioDuration}
                  peaks={waveformPeaks}
                  clipStart={clipStart}
                  clipEnd={clipEnd}
                  onChangeStart={(value) => setClipStart(clampNumber(value, 0, Math.max(0, clipEnd || audioDuration || 0)))}
                  onChangeEnd={(value) => setClipEnd(clampNumber(value, clipStart, audioDuration || value))}
                />
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <RangeField label="Start" min={0} max={audioDuration || 1} step={0.01} value={clipStart} onChange={(value) => setClipStart(clampNumber(value, 0, Math.max(0, clipEnd || audioDuration || 0)))} />
                <RangeField label="End" min={0} max={audioDuration || 1} step={0.01} value={clipEnd} onChange={(value) => setClipEnd(clampNumber(value, clipStart, audioDuration || value))} />
                <RangeField label="Fade in" min={0} max={Math.max(0, clipLength)} step={0.01} value={fadeInSeconds} onChange={setFadeInSeconds} />
                <RangeField label="Fade out" min={0} max={Math.max(0, clipLength)} step={0.01} value={fadeOutSeconds} onChange={setFadeOutSeconds} />
                <RangeField label="Gain" min={0} max={2} step={0.01} value={gain} onChange={setGain} />
                <RangeField label="Playback rate" min={0.5} max={1.5} step={0.01} value={playbackRate} onChange={setPlaybackRate} />
              </div>

              <div className="rounded-2xl border border-teal-100 bg-white p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900">Section markers</p>
                    <p className="text-xs text-slate-500">Keep arrangement cues attached to the audio edit.</p>
                  </div>
                  <button type="button" onClick={addMarker} disabled={!sourceAudioBuffer} className="rounded-full border border-slate-300 px-3 py-1.5 text-sm text-slate-900 disabled:opacity-50">
                    Add marker
                  </button>
                </div>

                <div className="mt-3 space-y-3">
                  {markers.length ? markers.map((marker) => (
                    <div key={marker.id} className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-[1fr_160px_auto]">
                      <input value={marker.label} onChange={(event) => updateMarker(marker.id, "label", event.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
                      <input value={marker.seconds} type="number" min={clipStart} max={clipEnd || audioDuration} step={0.01} onChange={(event) => updateMarker(marker.id, "seconds", event.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
                      <button type="button" onClick={() => removeMarker(marker.id)} className="rounded-full border border-rose-200 px-3 py-2 text-sm text-rose-700 hover:bg-rose-50">Remove</button>
                    </div>
                  )) : (
                    <p className="text-sm text-slate-500">No markers yet.</p>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900">Stem lanes</p>
                    <p className="text-xs text-slate-500">Mute, solo, and rebalance extra layers without leaving the main studio.</p>
                  </div>
                  {cloudSyncing ? <p className="text-xs text-slate-500">Syncing cloud projects...</p> : null}
                </div>
                <div className="mt-3 space-y-3">
                  {stemTracks.length ? stemTracks.map((track) => (
                    <div key={track.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                        <div>
                          <p className="text-sm font-medium text-slate-900">{track.name}</p>
                          <p className="text-xs text-slate-500">{formatSeconds(track.duration)}</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button type="button" onClick={() => updateStemTrack(track.id, { muted: !track.muted })} className={track.muted ? "rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700" : "rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"}>Mute</button>
                          <button type="button" onClick={() => updateStemTrack(track.id, { solo: !track.solo })} className={track.solo ? "rounded-full border border-slate-300 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-900" : "rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"}>Solo</button>
                          <button type="button" onClick={() => removeStemTrack(track.id)} className="rounded-full border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50">Remove</button>
                        </div>
                      </div>
                      <audio controls src={track.objectUrl} className="mt-3 w-full" />
                      <RangeField label="Stem gain" min={0} max={2} step={0.01} value={track.gain} onChange={(value) => updateStemTrack(track.id, { gain: value })} />
                    </div>
                  )) : (
                    <p className="text-sm text-slate-500">No stems loaded yet.</p>
                  )}
                </div>
              </div>

              <button type="button" onClick={() => void renderEditedAudio()} disabled={(!sourceAudioBuffer && !stemTracks.length) || renderingAudio} className="inline-flex rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                {renderingAudio ? "Rendering WAV..." : "Download edited WAV"}
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className="ai-card rounded-[1.75rem] border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Song editor</p>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-950">Edit the generated draft like a premium session file.</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={downloadLyrics} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50">Download lyrics</button>
                <button type="button" onClick={downloadProjectBrief} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50">Download project brief</button>
              </div>
            </div>

            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <label className="block text-sm font-medium text-slate-800">
                Title
                <input value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} className="mt-2 w-full rounded-2xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
              </label>
              <label className="block text-sm font-medium text-slate-800">
                Genre
                <input value={draft.genre} onChange={(event) => setDraft((current) => ({ ...current, genre: event.target.value }))} className="mt-2 w-full rounded-2xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
              </label>
              <label className="block text-sm font-medium text-slate-800">
                Mood
                <input value={draft.mood} onChange={(event) => setDraft((current) => ({ ...current, mood: event.target.value }))} className="mt-2 w-full rounded-2xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
              </label>
              <label className="block text-sm font-medium text-slate-800">
                Key
                <input value={draft.keySignature} onChange={(event) => setDraft((current) => ({ ...current, keySignature: event.target.value }))} className="mt-2 w-full rounded-2xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
              </label>
              <label className="block text-sm font-medium text-slate-800">
                BPM
                <input value={draft.bpm} type="number" min={40} max={220} onChange={(event) => setDraft((current) => ({ ...current, bpm: clampNumber(Number(event.target.value), 40, 220) }))} className="mt-2 w-full rounded-2xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
              </label>
              <label className="block text-sm font-medium text-slate-800 md:col-span-2">
                Hook
                <textarea value={draft.hook} onChange={(event) => setDraft((current) => ({ ...current, hook: event.target.value }))} className="mt-2 min-h-[92px] w-full rounded-2xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
              </label>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="ai-card rounded-[1.75rem] border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Lyrics</p>
              <div className="mt-4 space-y-4">
                {draft.lyricsSections.map((section, index) => (
                  <div key={`${section.section}-${index}`} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                    <input value={section.section} onChange={(event) => updateLyricsSection(index, "section", event.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-slate-900" />
                    <textarea value={section.lyrics} onChange={(event) => updateLyricsSection(index, "lyrics", event.target.value)} className="mt-3 min-h-[140px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
                  </div>
                ))}
              </div>
            </div>

            <div className="ai-card rounded-[1.75rem] border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Arrangement</p>
              <div className="mt-4 space-y-4">
                {draft.arrangementSections.map((section, index) => (
                  <div key={`${section.section}-${index}`} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4">
                    <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-3">
                      <input value={section.section} onChange={(event) => updateArrangementSection(index, "section", event.target.value)} aria-label="Section name" className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-slate-900" />
                      <input value={section.bars} type="number" min={1} max={128} onChange={(event) => updateArrangementSection(index, "bars", clampNumber(Number(event.target.value), 1, 128))} aria-label="Bars" title="Bars" className="w-full min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
                    </div>
                    <textarea value={section.notes} onChange={(event) => updateArrangementSection(index, "notes", event.target.value)} className="mt-3 min-h-[110px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <ListEditorCard
              title="Sonic palette"
              accentClassName="text-teal-700"
              value={draft.sonicPalette.join("\n")}
              placeholder={"Warm Juno pad\nPunchy dry kick\nWide chorus guitar"}
              onChange={(value) => updateListField("sonicPalette", value)}
            />
            <ListEditorCard
              title="Production checklist"
              accentClassName="text-teal-700"
              value={draft.productionChecklist.join("\n")}
              placeholder={"Cut Verse 2 in half\nLayer octave vocal in chorus"}
              onChange={(value) => updateListField("productionChecklist", value)}
            />
            <ListEditorCard
              title="Mix checklist"
              accentClassName="text-teal-700"
              value={draft.mixChecklist.join("\n")}
              placeholder={"Tighten low-mid build-up\nOpen chorus vocals wider"}
              onChange={(value) => updateListField("mixChecklist", value)}
            />
          </div>

          <div className="ai-card rounded-[1.75rem] border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Artwork direction</p>
            <textarea value={draft.artworkDirection} onChange={(event) => setDraft((current) => ({ ...current, artworkDirection: event.target.value }))} placeholder="Cover art, visual moodboard, or release-world notes." className="mt-4 min-h-[140px] w-full rounded-2xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
          </div>
        </div>
      </section>
    </div>
  );
}

function buildProjectName(draft: SongDraft, songType: string) {
  return draft.title.trim() || songType.trim() || "Untitled project";
}

function buildProjectSnapshotFactory(input: {
  activeProjectId: string | null;
  songType: string;
  creativeDirection: string;
  draft: SongDraft;
  audioFileName: string | null;
  clipStart: number;
  clipEnd: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
  gain: number;
  playbackRate: number;
  demoAudioLength: DemoAudioLength;
  demoVariation: DemoVariation;
  markers: AudioMarker[];
  stemTracks: StemTrackSnapshot[];
}) {
  return {
    id: input.activeProjectId || `project-${Date.now()}`,
    name: buildProjectName(input.draft, input.songType),
    savedAt: new Date().toISOString(),
    songType: input.songType,
    creativeDirection: input.creativeDirection,
    draft: input.draft,
    editor: {
      audioFileName: input.audioFileName,
      clipStart: input.clipStart,
      clipEnd: input.clipEnd,
      fadeInSeconds: input.fadeInSeconds,
      fadeOutSeconds: input.fadeOutSeconds,
      gain: input.gain,
      playbackRate: input.playbackRate,
      demoAudioLength: input.demoAudioLength,
      demoVariation: input.demoVariation,
      markers: input.markers,
      stemTracks: input.stemTracks,
    },
  } satisfies PersistedStudioProject;
}

function WaveformEditor({
  duration,
  peaks,
  clipStart,
  clipEnd,
  onChangeStart,
  onChangeEnd,
}: {
  duration: number;
  peaks: number[];
  clipStart: number;
  clipEnd: number;
  onChangeStart: (value: number) => void;
  onChangeEnd: (value: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragHandleRef = useRef<"start" | "end" | null>(null);

  useEffect(() => {
    function onMove(event: PointerEvent) {
      if (!dragHandleRef.current || !containerRef.current || !duration) return;
      const rect = containerRef.current.getBoundingClientRect();
      const ratio = clampNumber((event.clientX - rect.left) / rect.width, 0, 1);
      const seconds = ratio * duration;
      if (dragHandleRef.current === "start") {
        onChangeStart(Math.min(seconds, clipEnd));
      } else {
        onChangeEnd(Math.max(seconds, clipStart));
      }
    }

    function onUp() {
      dragHandleRef.current = null;
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [clipEnd, clipStart, duration, onChangeEnd, onChangeStart]);

  const startPercent = duration ? (clipStart / duration) * 100 : 0;
  const endPercent = duration ? (clipEnd / duration) * 100 : 0;

  return (
    <div className="rounded-2xl border border-teal-100 bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-slate-900">Waveform trim</p>
        <p className="text-xs text-slate-500">Drag the handles to set the in and out points.</p>
      </div>
      <div ref={containerRef} className="relative mt-4 h-28 overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 px-2 py-3">
        <div className="pointer-events-none absolute inset-y-0 bg-teal-400/20" style={{ left: `${startPercent}%`, width: `${Math.max(0, endPercent - startPercent)}%` }} />
        <svg viewBox={`0 0 ${peaks.length || 1} 100`} className="h-full w-full">
          {peaks.map((peak, index) => {
            const barHeight = Math.max(4, peak * 92);
            const y = 50 - barHeight / 2;
            return <rect key={index} x={index + 0.15} y={y} width={0.7} height={barHeight} rx={0.3} fill="#b0ffbf" opacity="0.9" />;
          })}
        </svg>
        <button type="button" onPointerDown={() => { dragHandleRef.current = "start"; }} className="absolute top-0 bottom-0 z-10 w-4 -translate-x-1/2 rounded-full border border-teal-300 bg-teal-300/80" style={{ left: `${startPercent}%` }} aria-label="Drag start handle" />
        <button type="button" onPointerDown={() => { dragHandleRef.current = "end"; }} className="absolute top-0 bottom-0 z-10 w-4 -translate-x-1/2 rounded-full border border-teal-300 bg-teal-300/80" style={{ left: `${endPercent}%` }} aria-label="Drag end handle" />
      </div>
    </div>
  );
}

function ListEditorCard({
  title,
  accentClassName,
  value,
  placeholder,
  onChange,
}: {
  title: string;
  accentClassName: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <section className={`ai-card rounded-[1.75rem] border border-slate-200 bg-white p-5 shadow-sm ${accentClassName}`}>
      <p className="text-xs font-semibold uppercase tracking-[0.16em]">{title}</p>
      <textarea value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className="mt-4 min-h-[180px] w-full rounded-2xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-900" />
    </section>
  );
}

function RangeField({
  label,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block text-sm font-medium text-slate-800">
      <div className="flex items-center justify-between gap-3">
        <span>{label}</span>
        <span className="text-xs text-slate-500">{value.toFixed(2)}</span>
      </div>
      <input type="range" min={min} max={Math.max(min, max)} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} className="mt-2 w-full" />
    </label>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-teal-100 bg-white px-4 py-3">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">{label}</p>
      <p className="mt-2 text-sm font-medium text-slate-900">{value}</p>
    </div>
  );
}

async function safeJson(response: Response) {
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function triggerTextDownload(content: string, filename: string, type: string) {
  triggerBlobDownload(new Blob([content], { type }), filename);
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function audioBufferToWavBlob(audioBuffer: AudioBuffer) {
  const numberOfChannels = audioBuffer.numberOfChannels;
  const sampleRate = audioBuffer.sampleRate;
  const format = 1;
  const bitDepth = 16;
  const samples = audioBuffer.length;
  const blockAlign = numberOfChannels * bitDepth / 8;
  const buffer = new ArrayBuffer(44 + samples * blockAlign);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + samples * blockAlign, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, format, true);
  view.setUint16(22, numberOfChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(view, 36, "data");
  view.setUint32(40, samples * blockAlign, true);

  const channelData = Array.from({ length: numberOfChannels }, (_, index) => audioBuffer.getChannelData(index));
  let offset = 44;
  for (let sampleIndex = 0; sampleIndex < samples; sampleIndex += 1) {
    for (let channelIndex = 0; channelIndex < numberOfChannels; channelIndex += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[channelIndex][sampleIndex] || 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: "audio/wav" });
}

function writeString(view: DataView, offset: number, value: string) {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

function clampNumber(value: number, min: number, max: number) {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function formatSeconds(value: number) {
  const wholeSeconds = Math.max(0, Math.floor(value));
  const minutes = Math.floor(wholeSeconds / 60);
  const seconds = wholeSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function slugify(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "song";
}

function readStoredProjects() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STUDIO_PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isPersistedStudioProject) : [];
  } catch {
    return [];
  }
}

function writeStoredProjects(projects: PersistedStudioProject[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STUDIO_PROJECTS_STORAGE_KEY, JSON.stringify(projects));
}

function readStoredProject(storageKey: string) {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isPersistedStudioProject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredProject(storageKey: string, project: PersistedStudioProject) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(storageKey, JSON.stringify(project));
}

function isPersistedStudioProject(value: unknown): value is PersistedStudioProject {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string"
    && typeof record.name === "string"
    && typeof record.savedAt === "string"
    && typeof record.songType === "string"
    && typeof record.creativeDirection === "string"
    && typeof record.draft === "object"
    && !!record.draft
    && typeof record.editor === "object"
    && !!record.editor;
}

async function decodeAudioFile(file: File) {
  const arrayBuffer = await file.arrayBuffer();
  return decodeAudioArrayBuffer(arrayBuffer);
}

async function decodeAudioArrayBuffer(arrayBuffer: ArrayBuffer) {
  const AudioContextCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) {
    throw new Error("This browser cannot decode audio files.");
  }
  const audioContext = new AudioContextCtor();
  try {
    return await audioContext.decodeAudioData(arrayBuffer.slice(0));
  } finally {
    await audioContext.close();
  }
}

function sampleWaveform(audioBuffer: AudioBuffer, points: number) {
  const channel = audioBuffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / points));
  return Array.from({ length: points }, (_, index) => {
    const start = index * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let peak = 0;
    for (let cursor = start; cursor < end; cursor += 1) {
      peak = Math.max(peak, Math.abs(channel[cursor] || 0));
    }
    return peak;
  });
}

function buildDemoAudioPreset(input: {
  bpm: number;
  songType: string;
  mood: string;
  keySignature: string;
  creativeDirection: string;
  arrangementSections: ArrangementSection[];
  length: DemoAudioLength;
  variation: DemoVariation;
  seed: number;
}): DemoAudioPreset {
  const bpm = clampNumber(input.bpm || 110, 70, 160);
  const isMinor = /minor|dark|sad|moody|brooding/i.test(input.keySignature) || /dark|sad|moody|brooding/i.test(input.mood);
  const rootFrequency = keyToFrequency(input.keySignature);
  const prompt = `${input.songType} ${input.mood} ${input.creativeDirection}`.toLowerCase();
  const rng = createSeededRandom(input.seed);
  const style = selectDemoStyle(prompt, isMinor, input.variation);
  const barDuration = (60 / bpm) * 4;
  const targetSeconds = demoLengthToSeconds(input.length);
  const barCount = Math.max(4, Math.round(targetSeconds / barDuration));
  const durationSeconds = barCount * barDuration;

  return {
    bpm,
    rootFrequency,
    isMinor,
    durationSeconds,
    seed: input.seed,
    padType: pickSeeded(style.padTypes, rng),
    bassType: style.bassType,
    leadType: pickSeeded(style.leadTypes, rng),
    chordProgression: pickSeeded(isMinor ? style.minorProgressions : style.majorProgressions, rng),
    kickPattern: pickSeeded(style.kickPatterns, rng),
    snarePattern: pickSeeded(style.snarePatterns, rng),
    hatPattern: pickSeeded(style.hatPatterns, rng),
    bassPattern: pickSeeded(style.bassPatterns, rng),
    leadPattern: pickSeeded(style.leadPatterns, rng),
    padGain: style.padGain,
    bassGain: style.bassGain,
    leadGain: style.leadGain,
    hatGain: style.hatGain,
    snareGain: style.snareGain,
    textureGain: style.textureGain,
    padFilter: style.padFilter,
    leadFilter: style.leadFilter,
  };
}

async function renderDemoAudioBuffer(preset: DemoAudioPreset) {
  const sampleRate = 44100;
  const channels = 2;
  const frameCount = Math.ceil(preset.durationSeconds * sampleRate);
  const offline = new OfflineAudioContext(channels, frameCount, sampleRate);
  const rng = createSeededRandom(preset.seed);
  const beatDuration = 60 / preset.bpm;
  const barDuration = beatDuration * 4;
  const progression = preset.isMinor
    ? preset.chordProgression
    : preset.chordProgression;

  for (let barIndex = 0; barIndex * barDuration < preset.durationSeconds; barIndex += 1) {
    const chord = progression[barIndex % progression.length];
    const barStart = barIndex * barDuration;
    const sectionLift = 1 + ((barIndex % 8) >= 4 ? 0.12 : 0);

    for (const semitone of chord) {
      scheduleOscillator(offline, {
        frequency: preset.rootFrequency * Math.pow(2, semitone / 12),
        type: preset.padType,
        startTime: barStart,
        duration: barDuration,
        gain: preset.padGain * sectionLift,
        attack: 0.05,
        release: 0.28,
        filterFrequency: preset.padFilter,
      });

      if (preset.textureGain > 0) {
        scheduleOscillator(offline, {
          frequency: preset.rootFrequency * Math.pow(2, (semitone + 12) / 12),
          type: "triangle",
          startTime: barStart,
          duration: barDuration,
          gain: preset.textureGain,
          attack: 0.08,
          release: 0.36,
          filterFrequency: Math.min(3200, preset.padFilter + 500),
        });
      }
    }

    preset.bassPattern.forEach((beatOffset, index) => {
      const beatStart = barStart + beatOffset * beatDuration;
      scheduleOscillator(offline, {
        frequency: (preset.rootFrequency * Math.pow(2, chord[index % chord.length] / 12)) / 2,
        type: preset.bassType,
        startTime: beatStart,
        duration: beatDuration * 0.64,
        gain: preset.bassGain,
        attack: 0.01,
        release: 0.12,
        filterFrequency: 340,
      });
    });

    preset.kickPattern.forEach((beatOffset) => {
      scheduleKick(offline, barStart + beatOffset * beatDuration, 0.16, 0.58);
    });

    preset.snarePattern.forEach((beatOffset) => {
      scheduleNoiseBurst(offline, barStart + beatOffset * beatDuration, 0.11, preset.snareGain, 1400, rng);
    });

    preset.hatPattern.forEach((beatOffset) => {
      scheduleNoiseBurst(offline, barStart + beatOffset * beatDuration, 0.035, preset.hatGain, 5200, rng);
    });

    if (barIndex >= 1 || preset.durationSeconds <= 16) {
      preset.leadPattern.forEach((beatOffset, index) => {
        const melodyStep = chord[index % chord.length] + (index % 2 === 0 ? 12 : 7);
        scheduleOscillator(offline, {
          frequency: preset.rootFrequency * Math.pow(2, melodyStep / 12),
          type: preset.leadType,
          startTime: barStart + beatOffset * beatDuration,
          duration: beatDuration * 0.45,
          gain: preset.leadGain * (barIndex % 4 === 3 ? 1.15 : 1),
          attack: 0.01,
          release: 0.18,
          filterFrequency: preset.leadFilter,
        });
      });
    }
  }

  return offline.startRendering();
}

function scheduleOscillator(
  context: OfflineAudioContext,
  input: {
    frequency: number;
    type: OscillatorType;
    startTime: number;
    duration: number;
    gain: number;
    attack: number;
    release: number;
    filterFrequency?: number;
  }
) {
  const oscillator = context.createOscillator();
  oscillator.type = input.type;
  oscillator.frequency.setValueAtTime(input.frequency, input.startTime);

  const gainNode = context.createGain();
  gainNode.gain.setValueAtTime(0, input.startTime);
  gainNode.gain.linearRampToValueAtTime(input.gain, input.startTime + input.attack);
  gainNode.gain.setValueAtTime(input.gain, input.startTime + Math.max(input.attack, input.duration - input.release));
  gainNode.gain.linearRampToValueAtTime(0, input.startTime + input.duration);

  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = input.filterFrequency || 1400;

  oscillator.connect(filter);
  filter.connect(gainNode);
  gainNode.connect(context.destination);
  oscillator.start(input.startTime);
  oscillator.stop(input.startTime + input.duration);
}

function scheduleKick(context: OfflineAudioContext, startTime: number, duration: number, gain: number) {
  const oscillator = context.createOscillator();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(120, startTime);
  oscillator.frequency.exponentialRampToValueAtTime(38, startTime + duration);

  const gainNode = context.createGain();
  gainNode.gain.setValueAtTime(gain, startTime);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  oscillator.connect(gainNode);
  gainNode.connect(context.destination);
  oscillator.start(startTime);
  oscillator.stop(startTime + duration);
}

function scheduleNoiseBurst(context: OfflineAudioContext, startTime: number, duration: number, gain: number, highpassFrequency = 1800, random = Math.random) {
  const buffer = context.createBuffer(1, Math.max(1, Math.floor(duration * context.sampleRate)), context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = (random() * 2 - 1) * Math.exp(-index / data.length * 10);
  }

  const source = context.createBufferSource();
  source.buffer = buffer;

  const gainNode = context.createGain();
  gainNode.gain.setValueAtTime(gain, startTime);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  const filter = context.createBiquadFilter();
  filter.type = "highpass";
  filter.frequency.value = highpassFrequency;

  source.connect(filter);
  filter.connect(gainNode);
  gainNode.connect(context.destination);
  source.start(startTime);
  source.stop(startTime + duration);
}

function buildDemoMarkers(durationSeconds: number, arrangementSections: ArrangementSection[]) {
  if (!arrangementSections.length) {
    return [];
  }

  const bars = arrangementSections.map((section) => clampNumber(section.bars || 8, 1, 128));
  const totalBars = bars.reduce((sum, value) => sum + value, 0);
  let elapsedBars = 0;

  return arrangementSections.map((section, index) => {
    const seconds = totalBars ? (elapsedBars / totalBars) * durationSeconds : 0;
    elapsedBars += bars[index];
    return {
      id: `demo-marker-${index}`,
      label: section.section,
      seconds: Number(seconds.toFixed(2)),
    };
  });
}

function demoLengthToSeconds(length: DemoAudioLength) {
  switch (length) {
    case "teaser":
      return 12;
    case "extended":
      return 40;
    case "cinematic":
      return 56;
    case "single":
    default:
      return 24;
  }
}

function pickSeeded<T>(values: T[], random: () => number) {
  return values[Math.floor(random() * values.length)] || values[0];
}

function createSeededRandom(seed: number) {
  let state = (Math.floor(seed) || 1) >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function createRandomSeed() {
  return Math.max(1, Math.floor(Math.random() * 1_000_000_000));
}

function base64ToAudioBlob(base64: string, mimeType: string) {
  const binary = atob(base64.replace(/^data:.*?;base64,/, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: mimeType });
}

function mimeTypeToExtension(mimeType: string) {
  if (/mpeg|mp3/i.test(mimeType)) return "mp3";
  if (/ogg/i.test(mimeType)) return "ogg";
  if (/wav/i.test(mimeType)) return "wav";
  if (/flac/i.test(mimeType)) return "flac";
  return "wav";
}

function selectDemoStyle(prompt: string, isMinor: boolean, variation: DemoVariation) {
  const adventurous = variation === "wide";
  const profiles = [
    {
      match: /house|club|dance|edm|techno|festival|electro/,
      padTypes: ["sawtooth", "square"] as OscillatorType[],
      leadTypes: ["square", "sawtooth"] as OscillatorType[],
      bassType: "sawtooth" as OscillatorType,
      majorProgressions: [
        [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]],
        [[0, 4, 7], [5, 9, 12], [9, 12, 16], [7, 11, 14]],
      ],
      minorProgressions: [
        [[0, 3, 7], [7, 10, 14], [8, 12, 15], [5, 8, 12]],
        [[0, 3, 7], [5, 8, 12], [10, 14, 17], [7, 10, 14]],
      ],
      kickPatterns: adventurous ? [[0, 1, 2, 3], [0, 1, 2, 2.75, 3]] : [[0, 1, 2, 3]],
      snarePatterns: [[1, 3]],
      hatPatterns: adventurous ? [[0.5, 1.5, 2.25, 2.5, 3.5], [0.5, 1.5, 2.5, 3.5]] : [[0.5, 1.5, 2.5, 3.5]],
      bassPatterns: adventurous ? [[0, 0.75, 1.5, 2, 2.75, 3.5], [0, 1, 1.75, 2.5, 3.25]] : [[0, 1, 2, 3]],
      leadPatterns: adventurous ? [[0.5, 1.5, 2.5, 3.25], [0.25, 1.25, 2.25, 3.5]] : [[0.5, 2.5]],
      padGain: 0.03,
      bassGain: 0.09,
      leadGain: 0.05,
      hatGain: 0.03,
      snareGain: 0.07,
      textureGain: 0.02,
      padFilter: 2100,
      leadFilter: 2600,
    },
    {
      match: /trap|drill|808|hip hop|hip-hop|rap/,
      padTypes: ["triangle", "square"] as OscillatorType[],
      leadTypes: ["triangle", "square"] as OscillatorType[],
      bassType: "square" as OscillatorType,
      majorProgressions: [
        [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]],
      ],
      minorProgressions: [
        [[0, 3, 7], [8, 12, 15], [5, 8, 12], [10, 14, 17]],
        [[0, 3, 7], [7, 10, 14], [5, 8, 12], [3, 7, 10]],
      ],
      kickPatterns: adventurous ? [[0, 1.5, 2.75, 3.25], [0, 1.75, 2.5, 3.5]] : [[0, 2.5, 3.25]],
      snarePatterns: [[1.5, 3.5]],
      hatPatterns: adventurous ? [[0.5, 0.75, 1, 1.5, 2.5, 2.75, 3, 3.5], [0.5, 1.25, 1.75, 2.5, 3.25, 3.75]] : [[0.5, 1.5, 2.5, 3.5]],
      bassPatterns: adventurous ? [[0, 0.75, 1.5, 2.5, 3.25], [0, 1, 2.25, 3.25]] : [[0, 1.5, 2.5, 3.25]],
      leadPatterns: adventurous ? [[1.75, 3.25], [0.75, 2.75, 3.5]] : [[1.75, 3.25]],
      padGain: 0.026,
      bassGain: 0.12,
      leadGain: 0.038,
      hatGain: 0.022,
      snareGain: 0.08,
      textureGain: 0.012,
      padFilter: 1200,
      leadFilter: 1900,
    },
    {
      match: /ambient|cinematic|soundtrack|score|dream|meditation|atmospheric/,
      padTypes: ["triangle", "sine"] as OscillatorType[],
      leadTypes: ["sine", "triangle"] as OscillatorType[],
      bassType: "triangle" as OscillatorType,
      majorProgressions: [
        [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]],
      ],
      minorProgressions: [
        [[0, 3, 7], [8, 12, 15], [5, 8, 12], [10, 14, 17]],
      ],
      kickPatterns: adventurous ? [[0, 2.5], [0, 3]] : [[0, 2]],
      snarePatterns: adventurous ? [[3]] : [[2.5]],
      hatPatterns: adventurous ? [[1.5, 3.5], [0.75, 2.75]] : [[1.5, 3.5]],
      bassPatterns: adventurous ? [[0, 2, 3], [0, 1.5, 3]] : [[0, 2]],
      leadPatterns: adventurous ? [[1, 2.5], [0.5, 3]] : [[2]],
      padGain: 0.04,
      bassGain: 0.05,
      leadGain: 0.03,
      hatGain: 0.015,
      snareGain: 0.04,
      textureGain: 0.03,
      padFilter: 1600,
      leadFilter: 1800,
    },
    {
      match: /rock|indie|guitar|anthem|band|punk|alt/,
      padTypes: ["square", "sawtooth"] as OscillatorType[],
      leadTypes: ["square", "triangle"] as OscillatorType[],
      bassType: "triangle" as OscillatorType,
      majorProgressions: [
        [[0, 4, 7], [5, 9, 12], [7, 11, 14], [4, 7, 11]],
      ],
      minorProgressions: [
        [[0, 3, 7], [5, 8, 12], [7, 10, 14], [3, 7, 10]],
      ],
      kickPatterns: adventurous ? [[0, 1, 2.5, 3], [0, 1.5, 2, 3]] : [[0, 2, 3]],
      snarePatterns: [[1, 3]],
      hatPatterns: adventurous ? [[0.5, 1.5, 2.5, 3.5], [0.5, 1, 2.5, 3.5]] : [[0.5, 1.5, 2.5, 3.5]],
      bassPatterns: adventurous ? [[0, 1, 2, 2.5, 3.5], [0, 1.5, 2.5, 3.5]] : [[0, 1, 2, 3]],
      leadPatterns: adventurous ? [[0.5, 1.5, 2.5], [1, 3]] : [[1, 3]],
      padGain: 0.034,
      bassGain: 0.078,
      leadGain: 0.042,
      hatGain: 0.022,
      snareGain: 0.06,
      textureGain: 0.016,
      padFilter: 1750,
      leadFilter: 2200,
    },
    {
      match: /lofi|lo-fi|chill|jazzy|neo soul|neo-soul|rnb|r&b/,
      padTypes: ["triangle", "sawtooth"] as OscillatorType[],
      leadTypes: ["sine", "triangle"] as OscillatorType[],
      bassType: "triangle" as OscillatorType,
      majorProgressions: [
        [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]],
      ],
      minorProgressions: [
        [[0, 3, 7], [8, 12, 15], [5, 8, 12], [10, 14, 17]],
      ],
      kickPatterns: adventurous ? [[0, 1.75, 2.75], [0, 1.5, 3]] : [[0, 2.5]],
      snarePatterns: [[1, 3]],
      hatPatterns: adventurous ? [[0.75, 1.5, 2.25, 3.25], [0.5, 1.5, 2.75, 3.5]] : [[0.5, 1.5, 2.5, 3.5]],
      bassPatterns: adventurous ? [[0, 1.5, 2.25, 3.25], [0, 1, 2.5, 3.5]] : [[0, 1.5, 3]],
      leadPatterns: adventurous ? [[1.25, 2.75], [0.75, 2.25, 3.5]] : [[2.5]],
      padGain: 0.032,
      bassGain: 0.062,
      leadGain: 0.032,
      hatGain: 0.02,
      snareGain: 0.055,
      textureGain: 0.02,
      padFilter: 1450,
      leadFilter: 1750,
    },
  ];

  return profiles.find((profile) => profile.match.test(prompt)) || {
    padTypes: [isMinor ? "triangle" : "sawtooth"] as OscillatorType[],
    leadTypes: [isMinor ? "triangle" : "square"] as OscillatorType[],
    bassType: "triangle" as OscillatorType,
    majorProgressions: [
      [[0, 4, 7], [5, 9, 12], [7, 11, 14], [4, 7, 11]],
      [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]],
    ],
    minorProgressions: [
      [[0, 3, 7], [5, 8, 12], [7, 10, 14], [3, 7, 10]],
      [[0, 3, 7], [8, 12, 15], [5, 8, 12], [10, 14, 17]],
    ],
    kickPatterns: adventurous ? [[0, 1, 2.5, 3], [0, 1.5, 2.5, 3.5]] : [[0, 1, 2, 3]],
    snarePatterns: [[1, 3]],
    hatPatterns: adventurous ? [[0.5, 1.5, 2.5, 3, 3.5], [0.75, 1.5, 2.5, 3.5]] : [[0.5, 1.5, 2.5, 3.5]],
    bassPatterns: adventurous ? [[0, 0.75, 1.5, 2.5, 3.25], [0, 1, 2, 3]] : [[0, 1, 2, 3]],
    leadPatterns: adventurous ? [[0.5, 2, 3.25], [1, 2.5, 3.5]] : [[1.5, 3]],
    padGain: 0.034,
    bassGain: 0.07,
    leadGain: 0.038,
    hatGain: 0.024,
    snareGain: 0.06,
    textureGain: 0.016,
    padFilter: 1700,
    leadFilter: 2100,
  };
}

function keyToFrequency(keySignature: string) {
  const normalized = keySignature.trim().toUpperCase();
  const root = normalized.split(/\s+/)[0] || "C";
  const frequencies: Record<string, number> = {
    C: 261.63,
    "C#": 277.18,
    DB: 277.18,
    D: 293.66,
    "D#": 311.13,
    EB: 311.13,
    E: 329.63,
    F: 349.23,
    "F#": 369.99,
    GB: 369.99,
    G: 392,
    "G#": 415.3,
    AB: 415.3,
    A: 440,
    "A#": 466.16,
    BB: 466.16,
    B: 493.88,
  };
  return frequencies[root] || 261.63;
}