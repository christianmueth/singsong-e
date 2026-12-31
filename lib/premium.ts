/**
 * Premium given without a subscription: accounts whose verified email is listed in the
 * PREMIUM_EMAILS environment variable (comma-separated, set on the server only, never in the code)
 * have Premium as if they paid for it.
 */
import { currentUser } from "@clerk/nextjs/server";
import { hasDatabaseUrl, prisma } from "@/lib/db";

/** The listed emails, lower-cased. */
export function premiumEmails(env: Record<string, string | undefined> = process.env): Set<string> {
  return new Set(
    (env.PREMIUM_EMAILS ?? "")
      .split(/[,;\s]+/)
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email.includes("@")),
  );
}

type ClerkEmail = { emailAddress?: string; verification?: { status?: string } | null };

/** Whether any of these addresses is listed; only verified addresses count, so no one can claim one. */
export function emailsGrantPremium(addresses: ClerkEmail[], env: Record<string, string | undefined> = process.env): boolean {
  const listed = premiumEmails(env);
  if (!listed.size) return false;
  return addresses.some((address) => address.verification?.status === "verified" && listed.has((address.emailAddress ?? "").trim().toLowerCase()));
}

/** Whether the signed-in person has Premium given by the list. False when not signed in or on any error. */
export async function hasGrantedPremium(): Promise<boolean> {
  if (!premiumEmails().size) return false;
  try {
    const user = await currentUser();
    return Boolean(user && emailsGrantPremium(user.emailAddresses as ClerkEmail[]));
  } catch {
    return false;
  }
}

/** Whether the signed-in person has Premium: a paid subscription, or given by the list. */
export async function isPremiumUser(clerkUserId: string): Promise<boolean> {
  if (hasDatabaseUrl) {
    const user = await prisma.user.findFirst({ where: { clerkUserId }, select: { isPremium: true } }).catch(() => null);
    if (user?.isPremium) return true;
  }
  return hasGrantedPremium();
}
