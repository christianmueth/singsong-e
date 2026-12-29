import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { del } from "@vercel/blob";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { runpodState } from "@/lib/timeline/produce";
import { cancelRunpodJob, getRunpodJob, getRunpodWorkers, RunpodError, submitRunpodBody } from "@/lib/timeline/runpod-produce";
import { produceStore, stemsLimits, STEMS_PROVIDER, type JobRecord } from "@/lib/timeline/produce-store";
import {
  CLOUD_STEMS,
  INPUT_TOKEN_MS,
  isBlobAt,
  OUTPUT_TOKEN_MS,
  readStemsOutput,
  splitId,
  stemPaths,
  stemsConfig,
  stemsFailure,
  stemsJobBody,
  STEMS_MAX_STEM_BYTES,
  STEMS_MAX_UPLOAD_BYTES,
  type CloudStem,
  type StemsConfig,
} from "@/lib/timeline/stems-cloud";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Stem splitting on a cloud GPU (RunPod Serverless running runpod/stems-worker, Demucs).
 * Needs RUNPOD_API_KEY, RUNPOD_STEMS_ENDPOINT_ID and BLOB_READ_WRITE_TOKEN; without them the
 * studio splits in the browser as before.
 *
 * POST { mode: "upload", bytes }          → { ticket, pathname, token }  (limits checked here)
 *   The browser uploads the clip as WAV to `pathname` with the one-file `token`.
 * POST { mode: "start", ticket, url }     → { job }
 * POST { mode: "status", job }            → { status: queued | initializing | generating | done | failed, stems?, error? }
 * POST { mode: "cleanup", job }           → deletes the clip and the stems from storage
 * POST { mode: "cancel", job | ticket }   → cancels, and deletes what was uploaded
 * GET                                     → { available }. It never contacts RunPod.
 */

const hasClerkEnv = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });
const store = () => produceStore();
const quietly = (work: Promise<unknown>) => work.catch((error) => console.warn("[stems] bookkeeping failed", error instanceof Error ? error.message : error));

async function signedIn() {
  if (!hasClerkEnv) return "local";
  const session = await auth();
  return session.userId ?? null;
}

/** The split's files, kept on its record so they can be deleted afterwards. */
type Files = { id: string; input?: string; stems?: string[] };
const filesOf = (record: JobRecord | null): Files | null => {
  try {
    const data = record?.audioUrl ? (JSON.parse(record.audioUrl) as Files) : null;
    return data && typeof data.id === "string" ? data : null;
  } catch {
    return null;
  }
};

async function removeFiles(config: StemsConfig, files: Files | null) {
  if (!files) return;
  const urls = [files.input, ...(files.stems ?? [])].filter((url): url is string => typeof url === "string");
  if (urls.length) await del(urls, { token: config.blobToken }).catch((error) => console.warn("[stems] delete failed", error instanceof Error ? error.message : error));
}

/** A record of this person's: by ticket (the record id) or by RunPod job id. */
async function mine(userId: string, by: { ticket?: unknown; job?: unknown }) {
  const record = typeof by.ticket === "string" && /^[\w-]{4,64}$/.test(by.ticket) ? await store().get(by.ticket) : typeof by.job === "string" && /^[\w-]{6,100}$/.test(by.job) ? await store().find(STEMS_PROVIDER, by.job) : null;
  if (!record || record.provider !== STEMS_PROVIDER || record.clerkUserId !== userId) return null;
  return record;
}

export async function GET() {
  const userId = await signedIn();
  if (!userId) return fail("Sign in to split stems.", 401);
  return NextResponse.json({ ok: true, available: Boolean(stemsConfig()) });
}

export async function POST(req: Request) {
  const userId = await signedIn();
  if (!userId) return fail("Sign in to split stems.", 401);
  const config = stemsConfig();
  if (!config) return fail("Cloud stem splitting isn't set up on this server.", 503);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const mode = body?.mode;

  if (mode === "upload") {
    const bytes = body?.bytes;
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 44) return fail("Send the clip's size.", 400);
    if (bytes > STEMS_MAX_UPLOAD_BYTES) return fail("This clip is too long for the stem studio. Cut it to 10 minutes or less.", 413);
    const limits = stemsLimits();
    const reservation = await store().reserve(userId, STEMS_PROVIDER, limits);
    if (!reservation.ok) {
      if (reservation.reason === "user") return fail(`That's ${limits.perUser} stem splits today, the most for one day. Try again tomorrow.`, 429);
      if (reservation.reason === "everyone") return fail("Lots of stems are being split today. Try again tomorrow.", 429);
      if (reservation.reason === "active") return fail("You already have a split in progress. Wait for it to finish, then try again.", 429);
      return fail("The stem studio is busy right now. Try again in a few minutes.", 429);
    }
    const id = splitId();
    const paths = stemPaths(id);
    try {
      const token = await generateClientTokenFromReadWriteToken({
        token: config.blobToken,
        pathname: paths.input,
        allowedContentTypes: ["audio/wav"],
        maximumSizeInBytes: STEMS_MAX_UPLOAD_BYTES,
        validUntil: Date.now() + INPUT_TOKEN_MS,
        addRandomSuffix: false,
      });
      await quietly(store().update(reservation.id, { audioUrl: JSON.stringify({ id } satisfies Files) }));
      return NextResponse.json({ ok: true, ticket: reservation.id, pathname: paths.input, token });
    } catch (error) {
      await quietly(store().release(reservation.id));
      console.warn("[stems] token failed", error instanceof Error ? error.message : error);
      return fail("The upload couldn't be prepared. Try again.", 500);
    }
  }

  if (mode === "start") {
    const record = await mine(userId, { ticket: body?.ticket });
    const files = filesOf(record);
    if (!record || !files || record.status !== "starting") return fail("Unknown split.", 404);
    const paths = stemPaths(files.id);
    if (!isBlobAt(body?.url, config.storeId, paths.input)) return fail("The uploaded clip wasn't found.", 400);
    const inputUrl = body!.url as string;
    await quietly(store().update(record.id, { audioUrl: JSON.stringify({ ...files, input: inputUrl } satisfies Files) }));
    try {
      const outputs = {} as Record<CloudStem, { pathname: string; token: string }>;
      for (const stem of CLOUD_STEMS) {
        outputs[stem] = {
          pathname: paths.outputs[stem],
          token: await generateClientTokenFromReadWriteToken({
            token: config.blobToken,
            pathname: paths.outputs[stem],
            allowedContentTypes: ["audio/mpeg"],
            maximumSizeInBytes: STEMS_MAX_STEM_BYTES,
            validUntil: Date.now() + OUTPUT_TOKEN_MS,
            addRandomSuffix: false,
          }),
        };
      }
      const job = await submitRunpodBody(config.runpod, stemsJobBody(inputUrl, outputs));
      await quietly(store().attach(record.id, job));
      return NextResponse.json({ ok: true, job });
    } catch (error) {
      console.warn("[stems] submit failed", error instanceof Error ? error.message : error);
      const refused = error instanceof RunpodError && typeof error.httpStatus === "number";
      if (refused) await quietly(store().release(record.id));
      else await quietly(store().update(record.id, { status: "failed", error: "submit timed out" }));
      await removeFiles(config, { ...files, input: inputUrl });
      if (refused && error.httpStatus === 401) return fail("The stem studio refused this server's key. Check RUNPOD_API_KEY.", 502);
      return fail("The stem studio couldn't be reached. Try again in a moment.", 502);
    }
  }

  if (mode === "status") {
    const record = await mine(userId, { job: body?.job });
    if (!record || !record.providerJobId) return fail("Unknown split.", 404);
    const files = filesOf(record);
    if (record.status === "cancelled") return NextResponse.json({ ok: true, status: "failed", error: "The split was cancelled." });
    try {
      const job = await getRunpodJob(config.runpod, record.providerJobId);
      if (!job) {
        await quietly(store().update(record.id, { status: "failed", error: "expired" }));
        return NextResponse.json({ ok: true, status: "failed", error: "The split took too long and was dropped. Try again." });
      }
      const workers = job.status === "IN_QUEUE" ? await getRunpodWorkers(config.runpod) : null;
      const status = runpodState(job.status, workers);
      if (status === "done") {
        const read = readStemsOutput(job.output, config.storeId, files ? stemPaths(files.id).outputs : undefined);
        if (!read.ok) {
          console.warn(`[stems] job ${record.providerJobId} output refused: ${read.detail}`);
          await quietly(store().update(record.id, { status: "failed", error: read.detail.slice(0, 300) }));
          return NextResponse.json({ ok: true, status: "failed", error: read.error });
        }
        if (record.status !== "done") await quietly(store().update(record.id, { status: "done", audioUrl: JSON.stringify({ ...(files ?? { id: "" }), stems: read.stems.map((stem) => stem.url) } satisfies Files) }));
        return NextResponse.json({ ok: true, status: "done", stems: read.stems, seconds: read.seconds });
      }
      if (status === "failed") {
        const detail = typeof job.error === "string" ? job.error : String((job.output as { error?: unknown } | undefined)?.error ?? job.status ?? "");
        console.warn(`[stems] job ${record.providerJobId} ended ${job.status}: ${detail.slice(0, 500)}`);
        await quietly(store().update(record.id, { status: job.status === "CANCELLED" ? "cancelled" : "failed", error: detail.slice(0, 300) }));
        await removeFiles(config, files);
        const error = job.status === "TIMED_OUT" ? "The stem studio took too long to start. Try again in a few minutes." : stemsFailure(detail);
        return NextResponse.json({ ok: true, status: "failed", error });
      }
      const recorded = status === "generating" ? "running" : "queued";
      if (record.status !== recorded) await quietly(store().update(record.id, { status: recorded }));
      return NextResponse.json({ ok: true, status });
    } catch (error) {
      if (error instanceof RunpodError && error.httpStatus === 401) return fail("The stem studio refused this server's key. Check RUNPOD_API_KEY.", 502);
      // A slow answer is not a failed split: the browser asks again.
      return NextResponse.json({ ok: true, status: "generating", retrying: true });
    }
  }

  if (mode === "cleanup" || mode === "cancel") {
    const record = await mine(userId, { job: body?.job, ticket: body?.ticket });
    if (!record) return fail("Unknown split.", 404);
    if (mode === "cancel") {
      if (record.providerJobId) await cancelRunpodJob(config.runpod, record.providerJobId);
      // Nothing was started yet: the split doesn't count.
      if (record.status === "starting") await quietly(store().release(record.id));
      else await quietly(store().update(record.id, { status: "cancelled" }));
    }
    const files = filesOf(record);
    // A cancelled split's stems may still arrive later; their tokens expire, and the paths are known.
    const stems = files ? Object.values(stemPaths(files.id).outputs) : [];
    await removeFiles(config, files ? { ...files, stems: [...(files.stems ?? []), ...(mode === "cancel" ? stems.map((path) => `https://${config.storeId.toLowerCase()}.public.blob.vercel-storage.com/${path}`) : [])] } : null);
    return NextResponse.json({ ok: true });
  }

  return fail("Unknown request.", 400);
}
