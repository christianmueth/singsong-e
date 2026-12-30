"use client";

/**
 * Tells an open tab when a newer version of the site is live, so nobody keeps working with features
 * that have since changed. Checks when the tab comes back into view (at most every 5 minutes) and
 * offers a reload in a toast; it never reloads by itself, so unsaved work is never lost.
 */
import { useEffect } from "react";
import { toast } from "sonner";

const EVERY = 5 * 60 * 1000;

export default function UpdateNotice({ version }: { version: string }) {
  useEffect(() => {
    if (!version) return;
    let last = Date.now();
    let told = false;
    const check = async () => {
      if (told || document.visibilityState !== "visible" || Date.now() - last < EVERY) return;
      last = Date.now();
      const live = (await fetch("/api/version", { cache: "no-store" }).then((response) => response.json()).catch(() => null)) as { version?: string } | null;
      if (!live?.version || live.version === version) return;
      told = true;
      toast("A new version of SingSong-E is out.", {
        description: "Reload to use it. Your projects are saved in this browser.",
        duration: Infinity,
        action: { label: "Reload", onClick: () => window.location.reload() },
      });
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [version]);
  return null;
}
