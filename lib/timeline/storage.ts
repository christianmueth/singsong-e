/**
 * Autosave for the timeline: projects and their audio live in this browser's IndexedDB.
 * - "projects": one row per project (name, timeline data, when it was saved).
 * - "audio": one row per audio buffer (raw samples), tagged with the project it belongs to.
 * Audio is written once, when it is recorded, imported or generated; the timeline data is
 * rewritten (cheaply) after every edit.
 */
import type { Project } from "./model";

const DB_NAME = "singsong-e-timeline";
const DB_VERSION = 1;
const LAST_KEY = "singsong-e:timeline-last-project";

export type ProjectRecord = { id: string; name: string; updatedAt: number; project: Project; takeCount: number };
export type ProjectSummary = Pick<ProjectRecord, "id" | "name" | "updatedAt"> & { clipCount: number };
type AudioRecord = { id: string; projectId: string; sampleRate: number; length: number; channels: Float32Array[] };

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "id" });
        if (!db.objectStoreNames.contains("audio")) db.createObjectStore("audio", { keyPath: "id" }).createIndex("projectId", "projectId");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        reject(request.error);
      };
    });
  }
  return dbPromise;
}

function done<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function finished(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function storageAvailable() {
  return typeof indexedDB !== "undefined";
}

/** Asks the browser not to clear this site's storage when space runs low. Best effort. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    // Not supported; storage still works, it just may be cleared under pressure.
  }
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const db = await openDb();
  const rows = await done(db.transaction("projects").objectStore("projects").getAll() as IDBRequest<ProjectRecord[]>);
  return rows
    .map((row) => ({ id: row.id, name: row.name, updatedAt: row.updatedAt, clipCount: row.project.clips.length }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveProject(record: ProjectRecord) {
  const db = await openDb();
  const tx = db.transaction("projects", "readwrite");
  tx.objectStore("projects").put(record);
  await finished(tx);
  rememberLastProject(record.id);
}

export async function saveAudio(id: string, projectId: string, buffer: AudioBuffer) {
  const db = await openDb();
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel).slice());
  const tx = db.transaction("audio", "readwrite");
  tx.objectStore("audio").put({ id, projectId, sampleRate: buffer.sampleRate, length: buffer.length, channels } satisfies AudioRecord);
  await finished(tx);
}

/**
 * Loads a project and the audio its clips use. Audio no longer used by any clip (for example after
 * a clip was deleted) is cleaned up here, since undo history does not survive a reload.
 */
export async function loadProject(id: string): Promise<{ record: ProjectRecord; buffers: Map<string, AudioBuffer> } | null> {
  const db = await openDb();
  const record = await done(db.transaction("projects").objectStore("projects").get(id) as IDBRequest<ProjectRecord | undefined>);
  if (!record) return null;
  const rows = await done(db.transaction("audio").objectStore("audio").index("projectId").getAll(id) as IDBRequest<AudioRecord[]>);
  const used = new Set(record.project.clips.map((clip) => clip.bufferId));
  const buffers = new Map<string, AudioBuffer>();
  const unused: string[] = [];
  for (const row of rows) {
    if (!used.has(row.id)) {
      unused.push(row.id);
      continue;
    }
    const buffer = new AudioBuffer({ length: row.length, numberOfChannels: row.channels.length, sampleRate: row.sampleRate });
    row.channels.forEach((data, channel) => buffer.copyToChannel(data, channel));
    buffers.set(row.id, buffer);
  }
  if (unused.length) {
    const tx = db.transaction("audio", "readwrite");
    unused.forEach((key) => tx.objectStore("audio").delete(key));
    await finished(tx).catch(() => undefined);
  }
  rememberLastProject(id);
  return { record, buffers };
}

export async function deleteProject(id: string) {
  const db = await openDb();
  const keys = await done(db.transaction("audio").objectStore("audio").index("projectId").getAllKeys(id));
  const tx = db.transaction(["projects", "audio"], "readwrite");
  tx.objectStore("projects").delete(id);
  keys.forEach((key) => tx.objectStore("audio").delete(key));
  await finished(tx);
  if (lastProjectId() === id) window.localStorage.removeItem(LAST_KEY);
}

export function lastProjectId() {
  try {
    return window.localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

function rememberLastProject(id: string) {
  try {
    window.localStorage.setItem(LAST_KEY, id);
  } catch {
    // Private mode or storage blocked: the project still saves, it just won't reopen by itself.
  }
}
