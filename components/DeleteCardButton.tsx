"use client";
import { useState } from "react";
import { toast } from "sonner";
import { confirmToast } from "@/lib/confirm-toast";
import { useRouter } from "next/navigation";

export default function DeleteCardButton({ cardId }: { cardId: string }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function onDelete() {
    if (busy) return;
    if (!(await confirmToast("Remove this study prompt?", { confirmLabel: "Remove", danger: true }))) return;

    setBusy(true);
    try {
      const res = await fetch(`/api/card/${cardId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("We couldn't remove this study prompt.");
      toast.success("Study prompt removed");
      router.refresh(); // ✅ re-renders the server page without a function prop
    } catch (e) {
      toast.error((e instanceof Error && e.message) || "We couldn't remove this study prompt.");
      setBusy(false);
    }
  }

  return (
    <button className="text-sm px-2 py-1 rounded bg-gray-200 hover:bg-gray-300" onClick={onDelete} disabled={busy}>
      {busy ? "Removing..." : "Remove"}
    </button>
  );
}
