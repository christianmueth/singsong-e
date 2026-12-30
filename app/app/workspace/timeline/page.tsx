import { redirect } from "next/navigation";

/** The timeline is the studio now: old links to it open the studio. */
export default function TimelinePage() {
  redirect("/app/workspace");
}
