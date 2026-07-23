import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma, safeUpsertUser } from "@/lib/db";
import { getOptionalClerkUserId } from "@/lib/clerk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROJECT_MODE = "workspace_music_project";
const PROJECT_ORIGIN = "workspace_music_studio";

type MusicProjectRequest = {
  project?: unknown;
  projectId?: string;
};

type StoredProjectMetadata = {
  projectId?: unknown;
  project?: unknown;
};

export async function GET() {
  try {
    const clerkUserId = await getOptionalClerkUserId("[WorkspaceMusicProjects][GET]");
    if (!clerkUserId) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { clerkUserId },
      select: { id: true },
    });

    if (!user) {
      return NextResponse.json({ ok: true, projects: [] });
    }

    const runs = await prisma.reasoningRun.findMany({
      where: {
        userId: user.id,
        mode: PROJECT_MODE,
        origin: PROJECT_ORIGIN,
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        metadata: true,
      },
      take: 200,
    });

    const latestByProject = new Map<string, unknown>();
    for (const run of runs) {
      const metadata = (run.metadata as StoredProjectMetadata | null) ?? null;
      const projectId = cleanString(metadata?.projectId);
      if (!projectId || latestByProject.has(projectId)) continue;
      latestByProject.set(projectId, metadata?.project ?? null);
    }

    const projects = Array.from(latestByProject.values()).filter(Boolean);
    return NextResponse.json({ ok: true, projects });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message || "Music projects are unavailable right now." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const clerkUserId = await getOptionalClerkUserId("[WorkspaceMusicProjects][POST]");
    if (!clerkUserId) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json()) as MusicProjectRequest;
    const project = sanitizeProject(body.project);
    if (!project) {
      return NextResponse.json({ ok: false, error: "A valid project is required." }, { status: 400 });
    }

    const user = await safeUpsertUser(clerkUserId, { id: true });
    if (!user) {
      return NextResponse.json({ ok: false, error: "Unable to resolve a user record." }, { status: 500 });
    }

    await prisma.reasoningRun.create({
      data: {
        userId: user.id,
        mode: PROJECT_MODE,
        origin: PROJECT_ORIGIN,
        title: cleanString((project as { name?: unknown }).name) || "Music project",
        metadata: {
          projectId: cleanString((project as { id?: unknown }).id),
          project,
        } as Prisma.InputJsonValue,
      },
    });

    return NextResponse.json({ ok: true, project });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message || "Music project save failed." }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const clerkUserId = await getOptionalClerkUserId("[WorkspaceMusicProjects][DELETE]");
    if (!clerkUserId) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json()) as MusicProjectRequest;
    const projectId = cleanString(body.projectId);
    if (!projectId) {
      return NextResponse.json({ ok: false, error: "Project id is required." }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { clerkUserId },
      select: { id: true },
    });

    if (!user) {
      return NextResponse.json({ ok: true, deletedCount: 0 });
    }

    const runs = await prisma.reasoningRun.findMany({
      where: {
        userId: user.id,
        mode: PROJECT_MODE,
        origin: PROJECT_ORIGIN,
      },
      select: { id: true, metadata: true },
      take: 500,
    });

    const ids = runs
      .filter((run) => cleanString(((run.metadata as StoredProjectMetadata | null) ?? null)?.projectId) === projectId)
      .map((run) => run.id);

    if (!ids.length) {
      return NextResponse.json({ ok: true, deletedCount: 0 });
    }

    const result = await prisma.reasoningRun.deleteMany({
      where: { id: { in: ids } },
    });

    return NextResponse.json({ ok: true, deletedCount: result.count });
  } catch (error: any) {
    return NextResponse.json({ ok: false, error: error?.message || "Music project delete failed." }, { status: 500 });
  }
}

function cleanString(value: unknown) {
  return String(value || "").trim();
}

function sanitizeProject(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const id = cleanString(record.id);
  const name = cleanString(record.name);
  if (!id || !name) return null;
  return record;
}