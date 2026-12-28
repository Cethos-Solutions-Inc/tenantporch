"use client";

import { useState } from "react";
import { toast } from "sonner";
import { sendTenantLogin } from "@/app/admin/actions/invite-actions";

export function SendLoginButton({ tenantId, email }: { tenantId: string; email: string }) {
  const [sending, setSending] = useState(false);

  async function send() {
    setSending(true);
    try {
      const result = await sendTenantLogin(tenantId);
      if (result.success) toast.success(`Login details emailed to ${email}`);
      else toast.error(result.error ?? "The email wasn't sent");
    } catch {
      toast.error("The email wasn't sent");
    } finally {
      setSending(false);
    }
  }

  return (
    <button
      type="button"
      onClick={send}
      disabled={sending}
      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-outline-variant/30 text-sm font-semibold text-on-surface hover:bg-surface-container-low transition-colors disabled:opacity-50"
    >
      <span className="material-symbols-outlined text-lg">key</span>
      {sending ? "Sending..." : "Email login details"}
    </button>
  );
}
