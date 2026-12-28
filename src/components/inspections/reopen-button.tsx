"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

export function ReopenButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function reopen() {
    setBusy(true);
    try {
      const response = await fetch(`/api/inspections/${id}/reopen`, { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong");
    }
    setBusy(false);
    setConfirming(false);
    router.refresh();
  }

  return (
    <div className="space-y-1 border-t border-black/10 pt-4">
      <button
        type="button"
        disabled={busy}
        onClick={() => (confirming ? reopen() : setConfirming(true))}
        className="text-sm font-semibold text-primary underline disabled:opacity-50"
      >
        {confirming ? "Yes, cancel the link and change it" : "Change the report"}
      </button>
      <p className="text-xs text-on-surface-variant">
        The link already sent stops working, and you sign again when you send the new one.
      </p>
    </div>
  );
}
