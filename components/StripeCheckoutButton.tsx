"use client";

import { useState } from "react";
import { toast } from "sonner";

type StripeCheckoutButtonProps = {
  variant?: "primary" | "secondary";
  children?: React.ReactNode;
};

async function safeJson(response: Response) {
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export default function StripeCheckoutButton({
  variant = "primary",
  children = "Upgrade to Premium",
}: StripeCheckoutButtonProps) {
  const [loading, setLoading] = useState(false);

  async function handleCheckout() {
    if (loading) return;
    setLoading(true);

    try {
      const response = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await safeJson(response);
      if (!response.ok || !data?.ok || !data?.url) {
        throw new Error(data?.error || "Unable to start Stripe checkout.");
      }
      window.location.href = data.url;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to start Stripe checkout.");
      setLoading(false);
    }
  }

  const className = variant === "secondary"
    ? "rounded-full border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-amber-900 hover:bg-amber-50 disabled:opacity-60"
    : "rounded-full bg-slate-950 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60";

  return (
    <button type="button" onClick={() => void handleCheckout()} disabled={loading} className={className}>
      {loading ? "Redirecting..." : children}
    </button>
  );
}