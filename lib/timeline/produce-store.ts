/**
 * Limits and records for "Produce it", so GPU spending stays bounded.
 *
 * Every song started is a row in the ProduceJob table (Postgres, through Prisma). The limits are
 * counted from those rows, so they hold across Vercel's server instances and restarts:
 * - per person per day (PRODUCE_PER_DAY, default 2; Premium PRODUCE_PREMIUM_PER_DAY, default 20),
 * - Premium per person per 30 days (PRODUCE_PREMIUM_PER_MONTH, default 120),
 * - everyone together per day (PRODUCE_DAILY_CAP, default 100),
 * - one song in progress per person at a time,
 * - songs in progress for everyone together (PRODUCE_MAX_ACTIVE, default 3).
 * A song that could not even be submitted is removed again (it cost nothing). A song the GPU
 * worked on counts, even if it failed.
 *
 * Until the table exists (`npx prisma db push`), or if the database can't be reached, the same
 * limits are kept in this server instance's memory instead, as before.
 */

import { prisma, hasDatabaseUrl } from "@/lib/db";

export const DAY_MS = 24 * 60 * 60 * 1000;
/** A job still "in progress" after this long is treated as dead (RunPod drops jobs after 30 min). */
export const ACTIVE_MS = 35 * 60 * 1000;
const ACTIVE = ["starting", "queued", "running"];

/** perMonth: songs per person over the last 30 days, when set. */
export type ProduceLimits = { perUser: number; dailyCap: number; maxActive: number; perMonth?: number };
export const MONTH_MS = 30 * DAY_MS;

const readLimit = (value: string | undefined, fallback: number) => {
  const number = Number(value ?? fallback);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : fallback;
};

/**
 * The "Produce it" limits. A produced song costs a few cents of GPU time (more after a cold start),
 * so the free plan gets a taste (PRODUCE_PER_DAY, default 2 a day) and Premium, $12 a month, gets
 * plenty while staying well under its price: PRODUCE_PREMIUM_PER_DAY (20 a day) and
 * PRODUCE_PREMIUM_PER_MONTH (120 in any 30 days).
 */
export function produceLimits(env: Record<string, string | undefined> = process.env, premium = false): ProduceLimits {
  const shared = { dailyCap: readLimit(env.PRODUCE_DAILY_CAP, 100), maxActive: readLimit(env.PRODUCE_MAX_ACTIVE, 3) };
  if (premium) return { ...shared, perUser: readLimit(env.PRODUCE_PREMIUM_PER_DAY, 20), perMonth: readLimit(env.PRODUCE_PREMIUM_PER_MONTH, 120) };
  return { ...shared, perUser: readLimit(env.PRODUCE_PER_DAY, 2) };
}

export type Reservation = { ok: true; id: string } | { ok: false; reason: "user" | "month" | "everyone" | "active" | "busy" };
export type JobRecord = { id: string; clerkUserId: string; provider: string; providerJobId: string | null; status: string; audioUrl: string | null; error: string | null; createdAt: Date };
export type JobUpdate = Partial<Pick<JobRecord, "status" | "audioUrl" | "error" | "providerJobId">>;

export interface ProduceStore {
  readonly persistent: boolean;
  /**
   * Starts a job if the limits allow. Only jobs whose provider is in `family` count toward them
   * (songs and stem splits have separate allowances); by default just `provider`.
   */
  reserve(userId: string, provider: string, limits: ProduceLimits, family?: string[]): Promise<Reservation>;
  attach(id: string, providerJobId: string): Promise<void>;
  release(id: string): Promise<void>;
  find(provider: string, providerJobId: string): Promise<JobRecord | null>;
  get(id: string): Promise<JobRecord | null>;
  update(id: string, change: JobUpdate): Promise<void>;
}

/** The providers whose jobs count together toward the "Produce it" limits. */
export const PRODUCE_FAMILY = ["runpod", "self", "fal"];
export const STEMS_PROVIDER = "runpod-stems";

/** Stem-splitting limits: STEMS_PER_DAY (10), STEMS_DAILY_CAP (200), STEMS_MAX_ACTIVE (3). */
export function stemsLimits(env: Record<string, string | undefined> = process.env): ProduceLimits {
  const base = produceLimits({ PRODUCE_PER_DAY: env.STEMS_PER_DAY ?? "10", PRODUCE_DAILY_CAP: env.STEMS_DAILY_CAP ?? "200", PRODUCE_MAX_ACTIVE: env.STEMS_MAX_ACTIVE ?? "3" });
  return base;
}

/** Decides a reservation from the counts (shared by both stores, so they agree). */
export function decide(counts: { mineToday: number; everyoneToday: number; mineActive: number; everyoneActive: number; mineMonth?: number }, limits: ProduceLimits): true | "user" | "month" | "everyone" | "active" | "busy" {
  if (counts.mineToday >= limits.perUser) return "user";
  if (limits.perMonth !== undefined && (counts.mineMonth ?? 0) >= limits.perMonth) return "month";
  if (counts.everyoneToday >= limits.dailyCap) return "everyone";
  if (counts.mineActive > 0) return "active";
  if (counts.everyoneActive >= limits.maxActive) return "busy";
  return true;
}

let counter = 0;
const localId = () => `mem${Date.now().toString(36)}${(counter++).toString(36)}`;

/** This server instance's memory: limits per instance only. */
export function memoryStore(now: () => number = Date.now): ProduceStore {
  const jobs = new Map<string, JobRecord>();
  const prune = () => {
    for (const [id, job] of jobs) if (now() - job.createdAt.getTime() >= MONTH_MS) jobs.delete(id);
  };
  const isActive = (job: JobRecord) => ACTIVE.includes(job.status) && now() - job.createdAt.getTime() < ACTIVE_MS;
  const today = (job: JobRecord) => now() - job.createdAt.getTime() < DAY_MS;
  return {
    persistent: false,
    async reserve(userId, provider, limits, family = [provider]) {
      prune();
      const month = [...jobs.values()].filter((job) => family.includes(job.provider));
      const all = month.filter(today);
      const mine = all.filter((job) => job.clerkUserId === userId);
      const mineMonth = month.filter((job) => job.clerkUserId === userId).length;
      const verdict = decide({ mineToday: mine.length, everyoneToday: all.length, mineActive: mine.filter(isActive).length, everyoneActive: all.filter(isActive).length, mineMonth }, limits);
      if (verdict !== true) return { ok: false, reason: verdict };
      const id = localId();
      jobs.set(id, { id, clerkUserId: userId, provider, providerJobId: null, status: "starting", audioUrl: null, error: null, createdAt: new Date(now()) });
      return { ok: true, id };
    },
    async attach(id, providerJobId) {
      const job = jobs.get(id);
      if (job) Object.assign(job, { providerJobId, status: "queued" });
    },
    async release(id) {
      jobs.delete(id);
    },
    async find(provider, providerJobId) {
      return [...jobs.values()].find((job) => job.provider === provider && job.providerJobId === providerJobId) ?? null;
    },
    async get(id) {
      return jobs.get(id) ?? null;
    },
    async update(id, change) {
      const job = jobs.get(id);
      if (job) Object.assign(job, change);
    },
  };
}

/** The ProduceJob table. Each reservation counts and inserts in one serializable transaction. */
export function prismaStore(client: typeof prisma = prisma, now: () => number = Date.now): ProduceStore {
  return {
    persistent: true,
    async reserve(userId, provider, limits, family = [provider]) {
      try {
        return await client.$transaction(
          async (tx) => {
            const dayAgo = new Date(now() - DAY_MS);
            const activeSince = new Date(now() - ACTIVE_MS);
            const kind = { provider: { in: family } };
            const [mineToday, everyoneToday, mineActive, everyoneActive, mineMonth] = await Promise.all([
              tx.produceJob.count({ where: { ...kind, clerkUserId: userId, createdAt: { gte: dayAgo } } }),
              tx.produceJob.count({ where: { ...kind, createdAt: { gte: dayAgo } } }),
              tx.produceJob.count({ where: { ...kind, clerkUserId: userId, status: { in: ACTIVE }, createdAt: { gte: activeSince } } }),
              tx.produceJob.count({ where: { ...kind, status: { in: ACTIVE }, createdAt: { gte: activeSince } } }),
              limits.perMonth === undefined ? Promise.resolve(0) : tx.produceJob.count({ where: { ...kind, clerkUserId: userId, createdAt: { gte: new Date(now() - MONTH_MS) } } }),
            ]);
            const verdict = decide({ mineToday, everyoneToday, mineActive, everyoneActive, mineMonth }, limits);
            if (verdict !== true) return { ok: false, reason: verdict } as Reservation;
            const row = await tx.produceJob.create({ data: { clerkUserId: userId, provider, status: "starting" }, select: { id: true } });
            return { ok: true, id: row.id } as Reservation;
          },
          { isolationLevel: "Serializable" },
        );
      } catch (error) {
        // Two requests at the same moment: one of them is asked to try again.
        if ((error as { code?: string })?.code === "P2034") return { ok: false, reason: "busy" };
        throw error;
      }
    },
    async attach(id, providerJobId) {
      await client.produceJob.update({ where: { id }, data: { providerJobId, status: "queued" } });
    },
    async release(id) {
      await client.produceJob.delete({ where: { id } }).catch(() => undefined);
    },
    async find(provider, providerJobId) {
      return client.produceJob.findUnique({ where: { provider_providerJobId: { provider, providerJobId } } });
    },
    async get(id) {
      return client.produceJob.findUnique({ where: { id } });
    },
    async update(id, change) {
      await client.produceJob.update({ where: { id }, data: change });
    },
  };
}

/**
 * The database store, falling back to memory for any call the database can't answer (no
 * DATABASE_URL, the table not created yet, or the database down). The fallback is logged once.
 */
export function fallbackStore(primary: ProduceStore | null, backup: ProduceStore, log: (message: string) => void = console.warn): ProduceStore {
  let warned = false;
  const attempt = async <T>(run: (store: ProduceStore) => Promise<T>): Promise<T> => {
    if (!primary) return run(backup);
    try {
      return await run(primary);
    } catch (error) {
      if (!warned) {
        warned = true;
        const code = (error as { code?: string })?.code;
        log(`[produce] Database limits unavailable (${code === "P2021" ? "ProduceJob table missing: run npx prisma db push" : code ?? "error"}); using this instance's memory.`);
      }
      return run(backup);
    }
  };
  return {
    get persistent() {
      return Boolean(primary) && !warned;
    },
    reserve: (userId, provider, limits, family) => attempt((store) => store.reserve(userId, provider, limits, family)),
    attach: (id, providerJobId) => attempt((store) => store.attach(id, providerJobId)),
    release: (id) => attempt((store) => store.release(id)),
    find: (provider, providerJobId) => attempt((store) => store.find(provider, providerJobId)),
    get: (id) => attempt((store) => store.get(id)),
    update: (id, change) => attempt((store) => store.update(id, change)),
  };
}

let shared: ProduceStore | null = null;
export function produceStore(): ProduceStore {
  shared ??= fallbackStore(hasDatabaseUrl ? prismaStore() : null, memoryStore());
  return shared;
}
