import { auth } from "@clerk/nextjs/server";

export const hasClerkServerEnv = Boolean(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY
);

export async function getOptionalClerkUserId(logLabel: string) {
  if (!hasClerkServerEnv) {
    return null;
  }

  try {
    const authResult = await auth();
    return authResult.userId || null;
  } catch (error) {
    console.error(`${logLabel} Clerk auth error:`, error);
    return null;
  }
}