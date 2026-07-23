import { redirect } from "next/navigation";
import ReasoningReplayConsole from "./ReasoningReplayConsole";
import { getOptionalClerkUserId } from "@/lib/clerk";
import { isInternalOperator } from "@/lib/internalAccess";

export const dynamic = "force-dynamic";

export default async function ReasoningPage() {
  const userId = await getOptionalClerkUserId("[ReasoningPage]");
  if (!userId) redirect(`/?next=${encodeURIComponent("/app/reasoning")}`);
  if (!isInternalOperator(userId)) redirect("/app");

  return <ReasoningReplayConsole />;
}