"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

export function StartButton({ leaseId }: { leaseId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    try {
      const response = await fetch("/api/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaseId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      router.push(`/admin/inspections/${result.id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The inspection could not be started");
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={start}
      disabled={busy}
      className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-on-primary disabled:opacity-50"
    >
      {busy ? "Starting…" : "Start inspection"}
    </button>
  );
}
