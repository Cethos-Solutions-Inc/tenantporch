"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

export function RequestActions({
  id,
  sendLabel,
  canCancel,
}: {
  id: string;
  sendLabel: string | null;
  canCancel: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function run(action: "send" | "cancel") {
    setBusy(true);
    try {
      const response = await fetch(`/api/signing/requests/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.emailError) toast.error(`The email was not sent: ${result.emailError}`);
      else toast.success(action === "send" ? "Email sent" : "Signing cancelled");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong");
    } finally {
      setBusy(false);
      setConfirming(false);
      router.refresh();
    }
  }

  const link = "text-sm font-semibold text-primary underline disabled:opacity-50";
  return (
    <>
      {sendLabel && (
        <button type="button" disabled={busy} onClick={() => run("send")} className={link}>
          {sendLabel}
        </button>
      )}
      {canCancel && (
        <button
          type="button"
          disabled={busy}
          onClick={() => (confirming ? run("cancel") : setConfirming(true))}
          className={`${link} text-error`}
        >
          {confirming ? "Yes, cancel signing" : "Cancel"}
        </button>
      )}
    </>
  );
}
