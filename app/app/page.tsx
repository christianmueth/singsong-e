export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";

export default function AppPage() {
  redirect("/app/workspace");
}
