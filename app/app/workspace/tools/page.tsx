import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

// Premium moved out of the studio to its own Billing page.
export default function WorkspaceToolsPage() {
  redirect("/billing");
}