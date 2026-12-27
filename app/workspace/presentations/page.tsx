import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

// The Briefs section was removed from the studio; old links land in the studio.
export default function WorkspacePresentationsAliasPage() {
  redirect("/app/workspace");
}