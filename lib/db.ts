import { PrismaClient, type Prisma } from "@prisma/client";

export const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);

declare global {
  // eslint-disable-next-line no-var
  var prisma: PrismaClient | undefined;
}

export const prisma =
  global.prisma ||
  createPrismaClient();

if (process.env.NODE_ENV !== "production") global.prisma = prisma;

function createPrismaClient(): PrismaClient {
  return new PrismaClient({
    log: ["warn", "error"],
  });
}

export function isMissingUserTableError(error: unknown) {
  const code = typeof (error as { code?: unknown } | null)?.code === "string"
    ? String((error as { code?: string }).code)
    : "";
  const table = String((error as { meta?: { table?: unknown } } | null)?.meta?.table || "");
  const message = String((error as { message?: unknown } | null)?.message || "");

  return (
    code === "P2021" &&
    (
      table.includes("User") ||
      /public\.User/i.test(message) ||
      /table\s+.*User\s+does not exist/i.test(message) ||
      /prisma\.user\.upsert\(\)/i.test(message)
    )
  );
}

export async function safeUpsertUser<T extends Prisma.UserSelect>(clerkUserId: string, select: T) {
  try {
    return await prisma.user.upsert({
      where: { clerkUserId },
      update: {},
      create: { clerkUserId },
      select,
    });
  } catch (error) {
    if (isMissingUserTableError(error)) {
      console.warn("[db] User table unavailable; skipping user persistence");
      return null;
    }
    throw error;
  }
}

export async function safeGetUserByClerkId<T extends Prisma.UserSelect>(params: {
  clerkUserId: string;
  select: T;
  createIfMissing?: boolean;
  logLabel?: string;
}) {
  const { clerkUserId, select, createIfMissing = false, logLabel = "[db]" } = params;

  try {
    if (createIfMissing) {
      return await safeUpsertUser(clerkUserId, select);
    }

    return await prisma.user.findUnique({
      where: { clerkUserId },
      select,
    });
  } catch (error) {
    console.error(`${logLabel} User lookup failed:`, error);
    return null;
  }
}
