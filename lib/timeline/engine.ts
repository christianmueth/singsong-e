/**
 * The timeline's audio engine, built on the Web Audio API.
 *
 * Sync: every clip is scheduled on the AudioContext clock (sample-accurate `start(when, offset)`),
 * never with JavaScript timers, so eight or more tracks stay locked together. A loop is played as
 * back-to-back "passes", and the next pass is scheduled shortly before the current one ends.
 *
 * Recording: the microphone is captured inside the audio graph by an AudioWorklet, so every recorded
 * sample carries an AudioContext frame number. The take is then placed on the timeline using that
 * clock minus the round-trip latency (output + input + a user offset), which differs per device.
 */
import { connectEffect, connectMaster, effectTail } from "./effects";
import { isDrumKit, sampleSetOf } from "./instruments";
import { renderKey } from "./midi";
import { beatLength, projectLength, audibleTrackIds, type Clip, type InstrumentId, type Project } from "./model";
import { isSetLoaded, loadSampleSet } from "./samples";
import { renderMidi, SYNTH_RATE } from "./synth";

type TrackNodes = { gain: GainNode; pan: StereoPannerNode; effect: string; chain: AudioNode[] };
/** One run through part of the timeline: timeline [posStart, posEnd) plays from ctxStart. */
type Pass = { ctxStart: number; posStart: number; posEnd: number; clickCursor: number };
type Recording = { node: AudioWorkletNode; source: MediaStreamAudioSourceNode; sink: GainNode; stream: MediaStream; chunks: Float32Array[]; firstFrame: number | null; inputLatency: number };

const START_DELAY = 0.06;
const LOOKAHEAD = 0.15;

const RECORDER_WORKLET = `
class SingSongRecorder extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) this.port.postMessage({ frame: currentFrame, data: channel.slice(0) });
    return true;
  }
}
registerProcessor("singsong-recorder", SingSongRecorder);
`;

export type EngineInfo = { sampleRate: number; baseLatency: number; outputLatency: number; state: string };

export class TimelineEngine {
  ctx: AudioContext | null = null;
  readonly buffers = new Map<string, AudioBuffer>();
  metronome = false;
  onEnded: (() => void) | null = null;

  private master: GainNode | null = null;
  private trackNodes = new Map<string, TrackNodes>();
  private sources: AudioScheduledSourceNode[] = [];
  private passes: Pass[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private project: Project | null = null;
  private loopOn = false;
  private pausedAt = 0;
  private recording: Recording | null = null;
  private workletReady = false;
  private clicks: { accent: AudioBuffer; beat: AudioBuffer } | null = null;
  private midiCache = new Map<string, AudioBuffer>();

  /** The audio a clip plays: its recording, or for a MIDI clip its notes rendered by the synth (cached). */
  bufferFor(clip: Clip, tempo: number): AudioBuffer | undefined {
    if (!clip.midi) return this.buffers.get(clip.bufferId);
    if (clip.midi.notes.length === 0) return undefined;
    // A recorded instrument sounds different once its samples arrive, so that is part of the key.
    const set = sampleSetOf(clip.midi.instrument);
    const key = renderKey(clip, tempo) + (set && isSetLoaded(set) ? "|rec" : "");
    let buffer = this.midiCache.get(key);
    if (buffer) {
      // Keep recently used renders at the end so the oldest are dropped first.
      this.midiCache.delete(key);
    } else {
      const data = renderMidi(clip.midi, tempo, clip.offset + clip.duration);
      buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: SYNTH_RATE });
      buffer.copyToChannel(data, 0);
      if (this.midiCache.size >= 64) this.midiCache.delete(this.midiCache.keys().next().value as string);
    }
    this.midiCache.set(key, buffer);
    return buffer;
  }

  /**
   * Loads the samples of the recorded instruments a project uses. Resolves true if a set finished
   * loading (sounds changed). With a timeout, gives up waiting after that many milliseconds; the
   * loading carries on and the synth stand-in plays meanwhile.
   */
  async loadInstruments(project: Project, timeoutMs?: number) {
    const sets = new Set<string>();
    for (const clip of project.clips) {
      const set = clip.midi ? sampleSetOf(clip.midi.instrument) : null;
      if (set && !isSetLoaded(set)) sets.add(set);
    }
    if (sets.size === 0) return false;
    const loaded = Promise.all([...sets].map(loadSampleSet)).then((results) => results.some(Boolean));
    if (timeoutMs === undefined) return loaded;
    return Promise.race([loaded, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs))]);
  }

  /** Plays one note straight away, to hear it while editing. */
  async previewNote(instrument: InstrumentId, pitch: number, velocity = 100) {
    const ctx = await this.ensure();
    if (!this.master) return;
    const set = sampleSetOf(instrument);
    if (set && !isSetLoaded(set)) await Promise.race([loadSampleSet(set), new Promise((resolve) => setTimeout(resolve, 1500))]);
    const data = renderMidi({ instrument, notes: [{ pitch, start: 0, length: 0.5, velocity }] }, 120, 0.6);
    const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: SYNTH_RATE });
    buffer.copyToChannel(data, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.master);
    source.start();
  }

  /** Creates the AudioContext on first use (it must follow a click or key press) and wakes it. */
  async ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.master = this.ctx.createGain();
      this.master.connect(connectMaster(this.ctx, this.ctx.destination));
    }
    if (this.ctx.state === "suspended") await this.ctx.resume();
    return this.ctx;
  }

  info(): EngineInfo | null {
    if (!this.ctx) return null;
    return { sampleRate: this.ctx.sampleRate, baseLatency: this.ctx.baseLatency || 0, outputLatency: this.ctx.outputLatency || 0, state: this.ctx.state };
  }

  get isPlaying() {
    return this.passes.length > 0;
  }

  get isRecording() {
    return this.recording !== null;
  }

  setMasterVolume(volume: number) {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.01);
  }

  /** Applies volume, pan, mute and solo immediately, also during playback. */
  applyMix(project: Project) {
    this.project = project;
    if (!this.ctx) return;
    const audible = audibleTrackIds(project);
    for (const track of project.tracks) {
      const nodes = this.nodesFor(track.id);
      nodes.gain.gain.setTargetAtTime(audible.has(track.id) ? track.volume : 0, this.ctx.currentTime, 0.01);
      nodes.pan.pan.setTargetAtTime(track.pan, this.ctx.currentTime, 0.01);
      const effect = track.effect ?? "dry";
      if (nodes.effect !== effect) {
        nodes.gain.disconnect();
        for (const node of nodes.chain) node.disconnect();
        nodes.chain = connectEffect(this.ctx, effect, nodes.gain, nodes.pan);
        nodes.effect = effect;
      }
    }
  }

  /** The playhead, in timeline seconds. */
  position() {
    if (!this.ctx || this.passes.length === 0) return this.pausedAt;
    const now = this.ctx.currentTime;
    const pass = this.currentPass(now);
    return Math.max(pass.posStart, Math.min(pass.posStart + (now - pass.ctxStart), pass.posEnd));
  }

  /** Starts playback from a timeline position. Called again after edits, from the current position. */
  play(project: Project, from: number) {
    if (!this.ctx) return;
    this.stopSources();
    this.applyMix(project);
    const { loop } = project;
    this.loopOn = loop.enabled && loop.end - loop.start > 0.1 && !this.recording;
    let start = Math.max(0, from);
    if (this.loopOn && start >= loop.end) start = loop.start;
    // While recording, playback keeps going past the last clip; otherwise it stops at the end.
    const end = this.loopOn ? loop.end : this.recording ? Number.POSITIVE_INFINITY : projectLength(project);
    if (!this.loopOn && !this.recording && start >= end) start = 0;
    this.schedulePass(project, start, end, this.ctx.currentTime + START_DELAY);
    this.timer = setInterval(() => this.tick(), 25);
  }

  /** Stops playback and remembers where it stopped. */
  stop() {
    this.pausedAt = this.position();
    this.stopSources();
  }

  seek(project: Project, position: number) {
    if (this.isPlaying) this.play(project, position);
    else this.pausedAt = Math.max(0, position);
  }

  /** Decodes an audio file (WAV, MP3, OGG and so on, whatever the browser supports). */
  async decode(data: ArrayBuffer) {
    const ctx = await this.ensure();
    return ctx.decodeAudioData(data);
  }

  /** Round-trip latency to subtract from a take: output, input, plus a manual offset in milliseconds. */
  roundTripLatency(offsetMs: number) {
    if (!this.ctx) return offsetMs / 1000;
    return (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0) + (this.recording?.inputLatency || 0) + offsetMs / 1000;
  }

  /** Opens the microphone and starts capturing. Call play() straight after. */
  async startRecording() {
    const ctx = await this.ensure();
    if (!this.workletReady) {
      const url = URL.createObjectURL(new Blob([RECORDER_WORKLET], { type: "application/javascript" }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      this.workletReady = true;
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "singsong-recorder", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
    // The worklet must be connected to the output to run; a silent gain keeps the mic out of the speakers.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    source.connect(node).connect(sink).connect(ctx.destination);
    const settings = stream.getAudioTracks()[0]?.getSettings() as MediaTrackSettings & { latency?: number };
    const recording: Recording = { node, source, sink, stream, chunks: [], firstFrame: null, inputLatency: Number(settings?.latency) || 0 };
    node.port.onmessage = (event: MessageEvent<{ frame: number; data: Float32Array }>) => {
      if (recording.firstFrame === null) recording.firstFrame = event.data.frame;
      recording.chunks.push(event.data.data);
    };
    this.recording = recording;
  }

  /**
   * Stops capturing and returns the take with the timeline position it belongs at.
   * Must be called before stop(), while the playback pass that was recorded over is still known.
   */
  finishRecording(offsetMs: number): { buffer: AudioBuffer; start: number; offset: number } | null {
    const recording = this.recording;
    const ctx = this.ctx;
    if (!recording || !ctx) return null;
    const latency = this.roundTripLatency(offsetMs);
    const pass = this.passes[0];
    recording.node.port.onmessage = null;
    recording.source.disconnect();
    recording.node.disconnect();
    recording.sink.disconnect();
    recording.stream.getTracks().forEach((track) => track.stop());
    this.recording = null;
    const length = recording.chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    if (!pass || recording.firstFrame === null || length === 0) return null;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const channel = buffer.getChannelData(0);
    let at = 0;
    for (const chunk of recording.chunks) {
      channel.set(chunk, at);
      at += chunk.length;
    }
    // A sample stamped at context time t was played along to timeline position pos(t) - latency.
    const firstTime = recording.firstFrame / ctx.sampleRate;
    const timelineAtFirst = pass.posStart + (firstTime - pass.ctxStart) - latency;
    // Drop anything captured before playback reached the start position.
    const offset = Math.max(0, pass.posStart - timelineAtFirst);
    return { buffer, start: Math.max(0, timelineAtFirst + offset), offset };
  }

  /** Renders the whole mix offline, faster than real time, for export. */
  async renderMix(project: Project, sampleRate = 44100) {
    // Reverb rings on after the last clip, so the export runs on long enough to keep it.
    const length = projectLength(project) + effectTail(project.tracks.map((track) => track.effect));
    const offline = new OfflineAudioContext(2, Math.max(1, Math.ceil(length * sampleRate)), sampleRate);
    const master = offline.createGain();
    master.connect(connectMaster(offline, offline.destination));
    const audible = audibleTrackIds(project);
    const nodes = new Map<string, GainNode>();
    for (const track of project.tracks) {
      const gain = offline.createGain();
      const pan = offline.createStereoPanner();
      gain.gain.value = audible.has(track.id) ? track.volume : 0;
      pan.pan.value = track.pan;
      connectEffect(offline, track.effect, gain, pan);
      pan.connect(master);
      nodes.set(track.id, gain);
    }
    for (const clip of project.clips) {
      const buffer = this.bufferFor(clip, project.tempo);
      const destination = nodes.get(clip.trackId);
      if (buffer && destination) scheduleClip(offline, buffer, clip, destination, 0, clip.start, clipEnd(clip), 0);
    }
    return offline.startRendering();
  }

  /**
   * Renders timeline [start, end) to mono at full volume, for listening analysis (key and chords).
   * Only tracks you can hear are included, and drum parts are left out because they blur harmony.
   */
  async renderRange(project: Project, start: number, end: number, sampleRate = 22050) {
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil((end - start) * sampleRate)), sampleRate);
    const audible = audibleTrackIds(project);
    for (const clip of project.clips) {
      const track = project.tracks.find((item) => item.id === clip.trackId);
      if (!track || !audible.has(track.id) || (clip.midi && isDrumKit(clip.midi.instrument)) || /^drums$/i.test(track.name)) continue;
      const buffer = this.bufferFor(clip, project.tempo);
      if (buffer) scheduleClip(offline, buffer, clip, offline.destination, 0, start, end, 0);
    }
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
  }

  private nodesFor(trackId: string) {
    let nodes = this.trackNodes.get(trackId);
    if (!nodes && this.ctx && this.master) {
      const gain = this.ctx.createGain();
      const pan = this.ctx.createStereoPanner();
      pan.connect(this.master);
      nodes = { gain, pan, effect: "dry", chain: connectEffect(this.ctx, "dry", gain, pan) };
      this.trackNodes.set(trackId, nodes);
    }
    return nodes as TrackNodes;
  }

  private currentPass(now: number) {
    let pass = this.passes[0];
    for (const candidate of this.passes) if (candidate.ctxStart <= now + 1e-4) pass = candidate;
    return pass;
  }

  private schedulePass(project: Project, posStart: number, posEnd: number, ctxStart: number) {
    if (!this.ctx) return;
    const beat = beatLength(project);
    this.passes.push({ ctxStart, posStart, posEnd, clickCursor: Math.ceil(posStart / beat - 1e-6) * beat });
    for (const clip of project.clips) {
      const buffer = this.bufferFor(clip, project.tempo);
      if (!buffer) continue;
      const source = scheduleClip(this.ctx, buffer, clip, this.nodesFor(clip.trackId).gain, ctxStart, posStart, posEnd, this.ctx.currentTime);
      if (source) this.sources.push(source);
    }
  }

  private tick() {
    const ctx = this.ctx;
    const project = this.project;
    if (!ctx || !project || this.passes.length === 0) return;
    const now = ctx.currentTime;
    const pass = this.currentPass(now);
    const passEnd = pass.ctxStart + (pass.posEnd - pass.posStart);
    // Drop passes that have finished.
    this.passes = this.passes.filter((item) => item === pass || item.ctxStart > now);
    if (this.loopOn) {
      if (this.passes[this.passes.length - 1] === pass && now > passEnd - 0.3) {
        this.schedulePass(project, project.loop.start, project.loop.end, passEnd);
      }
    } else if (now >= passEnd) {
      this.pausedAt = pass.posEnd;
      this.stopSources();
      this.onEnded?.();
      return;
    }
    if (this.metronome) this.scheduleClicks(project, now);
  }

  private scheduleClicks(project: Project, now: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    if (!this.clicks) this.clicks = { accent: makeClick(ctx, 1760), beat: makeClick(ctx, 1175) };
    const beat = beatLength(project);
    for (const pass of this.passes) {
      while (pass.clickCursor < pass.posEnd) {
        const when = pass.ctxStart + (pass.clickCursor - pass.posStart);
        if (when > now + LOOKAHEAD) break;
        if (when >= now - 0.005) {
          const source = ctx.createBufferSource();
          const beatIndex = Math.round(pass.clickCursor / beat);
          source.buffer = beatIndex % project.beatsPerBar === 0 ? this.clicks.accent : this.clicks.beat;
          source.connect(this.master);
          source.start(Math.max(when, now));
          this.sources.push(source);
        }
        pass.clickCursor += beat;
      }
    }
  }

  private stopSources() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
      source.disconnect();
    }
    this.sources = [];
    this.passes = [];
  }
}

function clipEnd(clip: Clip) {
  return clip.start + clip.duration;
}

/**
 * Plays the part of a clip that falls inside timeline [posStart, posEnd), with the pass starting at
 * context time ctxStart. Fades are drawn as a gain envelope. Returns null if nothing overlaps.
 */
function scheduleClip(ctx: BaseAudioContext, buffer: AudioBuffer, clip: Clip, destination: AudioNode, ctxStart: number, posStart: number, posEnd: number, now: number) {
  let segStart = Math.max(clip.start, posStart);
  const segEnd = Math.min(clipEnd(clip), posEnd);
  let when = ctxStart + (segStart - posStart);
  // If we are already past the segment's start (for example, resuming mid-clip), start now from the right spot.
  if (when < now) {
    segStart += now - when;
    when = now;
  }
  if (segEnd - segStart <= 0.001) return null;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const envelope = ctx.createGain();
  source.connect(envelope).connect(destination);

  const gainAt = (local: number) => {
    let gain = 1;
    if (clip.fadeIn > 0 && local < clip.fadeIn) gain = Math.min(gain, local / clip.fadeIn);
    if (clip.fadeOut > 0 && local > clip.duration - clip.fadeOut) gain = Math.min(gain, (clip.duration - local) / clip.fadeOut);
    return Math.max(0, gain);
  };
  const localStart = segStart - clip.start;
  const localEnd = segEnd - clip.start;
  const points = [clip.fadeIn, clip.duration - clip.fadeOut].filter((point) => point > localStart && point < localEnd).sort((a, b) => a - b);
  envelope.gain.setValueAtTime(gainAt(localStart), when);
  for (const point of [...points, localEnd]) envelope.gain.linearRampToValueAtTime(gainAt(point), when + (point - localStart));

  source.start(when, clip.offset + localStart, localEnd - localStart);
  return source;
}

function makeClick(ctx: BaseAudioContext, frequency: number) {
  const length = Math.floor(ctx.sampleRate * 0.03);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.sin((2 * Math.PI * frequency * i) / ctx.sampleRate) * Math.exp(-i / (length / 5)) * 0.5;
  return buffer;
}

/** Peak levels for drawing waveforms: `perSecond` bins, each the loudest sample in it (0 to 1). */
export function computePeaks(buffer: AudioBuffer, perSecond = 200) {
  const binSize = Math.max(1, Math.floor(buffer.sampleRate / perSecond));
  const bins = Math.ceil(buffer.length / binSize);
  const peaks = new Float32Array(bins);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let bin = 0; bin < bins; bin += 1) {
      let max = peaks[bin];
      const end = Math.min(data.length, (bin + 1) * binSize);
      for (let i = bin * binSize; i < end; i += 1) {
        const value = Math.abs(data[i]);
        if (value > max) max = value;
      }
      peaks[bin] = max;
    }
  }
  return peaks;
}

/** 16-bit PCM WAV, interleaved. */
export function encodeWav(buffer: AudioBuffer) {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const bytes = new ArrayBuffer(44 + frames * channels * 2);
  const view = new DataView(bytes);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + frames * channels * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, frames * channels * 2, true);
  const data = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
  let offset = 44;
  for (let i = 0; i < frames; i += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, data[channel][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([bytes], { type: "audio/wav" });
}
