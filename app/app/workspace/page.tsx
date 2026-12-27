import AiSurface from "@/components/AiSurface";
import WorkspaceSectionNav from "@/components/WorkspaceSectionNav";
import PremiumMusicStudio from "@/components/PremiumMusicStudio";
import PremiumStudioCard from "@/components/PremiumStudioCard";
import { getOptionalClerkUserId } from "@/lib/clerk";
import { safeGetUserByClerkId } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function WorkspacePage() {
  const userId = await getOptionalClerkUserId("[WorkspacePage]");
  const user = userId
    ? await safeGetUserByClerkId({
        clerkUserId: userId,
        select: { isPremium: true },
        createIfMissing: true,
        logLabel: "[WorkspacePage]",
      })
    : null;

  return (
    <AiSurface className="ai-stagger mx-auto flex max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <WorkspaceSectionNav currentPath="/app/workspace" />

      <PremiumMusicStudio isPremium={Boolean(user?.isPremium)} />

      <PremiumStudioCard isPremium={Boolean(user?.isPremium)} isSignedIn={Boolean(userId)} />
    </AiSurface>
  );
}