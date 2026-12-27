"use client";

import { useState } from "react";
import { toast } from "sonner";

async function safeJson(response: Response) {
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export default function StripePortalButton({ label = "Manage billing", fullWidth = false }: { label?: string; fullWidth?: boolean }) {
  const [loading, setLoading] = useState(false);

  async function handlePortal() {
    if (loading) return;
    setLoading(true);

    try {
      const response = await fetch("/api/stripe/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await safeJson(response);
      if (!response.ok || !data?.ok || !data?.url) {
        throw new Error(data?.error || "Unable to open billing portal.");
      }
      window.location.href = data.url;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to open billing portal.");
      setLoading(false);
    }
  }

  return (
    <button type="button" onClick={() => void handlePortal()} disabled={loading} className={`rounded-full border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-900 hover:bg-slate-50 disabled:opacity-60 ${fullWidth ? "w-full" : ""}`}>
      {loading ? "Opening..." : label}
    </button>
  );
}