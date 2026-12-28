"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

const DONE = {
  send: "Email sent",
  cancel: "Signing cancelled",
  file: "Saved under Documents",
};

export function RequestActions({
  id,
  sendLabel,
  canFile = false,
  canCancel,
}: {
  id: string;
  sendLabel: string | null;
  /** The signed copy can be put under Documents and isn't there. */
  canFile?: boolean;
  canCancel: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function run(action: keyof typeof DONE) {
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
      else toast.success(DONE[action]);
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
      {canFile && (
        <button type="button" disabled={busy} onClick={() => run("file")} className={link}>
          Save to Documents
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
