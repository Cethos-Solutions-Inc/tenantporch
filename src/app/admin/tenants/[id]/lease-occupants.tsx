"use client";

import { useState } from "react";
import { toast } from "sonner";
import { DateDisplay } from "@/components/shared/date-display";
import { addOccupant, refreshOccupantIdChecks } from "@/app/admin/actions/occupant-actions";
import type { OccupantIdStatus } from "@/lib/occupant-id-checks";

export type LeaseOccupant = {
  id: string;
  full_name: string;
  id_check_reference: string;
  id_check_status: OccupantIdStatus;
  name_on_id: string | null;
  id_verified_at: string | null;
};

const STATUS: Record<OccupantIdStatus, { label: string; style: string }> = {
  none: { label: "Not submitted", style: "bg-surface-variant text-on-surface-variant" },
  processing: { label: "Processing", style: "bg-secondary-fixed/30 text-on-secondary-fixed-variant" },
  verified: { label: "Verified", style: "bg-tertiary-fixed/30 text-on-tertiary-fixed-variant" },
  failed: { label: "Failed", style: "bg-error-container text-on-error-container" },
};

export function LeaseOccupants({
  leaseId,
  occupants,
}: {
  leaseId: string;
  occupants: LeaseOccupant[];
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"add" | "refresh" | null>(null);

  async function run(
    kind: "add" | "refresh",
    action: () => Promise<{ success: boolean; error?: string }>,
    done: string
  ) {
    setBusy(kind);
    try {
      const result = await action();
      if (result.success) {
        toast.success(done);
        if (kind === "add") setName("");
      } else toast.error(result.error ?? "Something went wrong");
    } catch {
      toast.error("Something went wrong");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="bg-surface-container-lowest rounded-3xl p-6 md:p-8 shadow-ambient-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          <span className="material-symbols-outlined text-primary">groups</span>
          <h2 className="font-headline font-bold text-xl">Other Adults on the Lease</h2>
        </div>
        {occupants.some((o) => o.id_check_status !== "verified") && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              run("refresh", () => refreshOccupantIdChecks(leaseId), "Up to date with Stripe")
            }
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-outline-variant/30 text-sm font-semibold text-on-surface hover:bg-surface-container-low transition-colors disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-lg">sync</span>
            {busy === "refresh" ? "Checking..." : "Check Stripe"}
          </button>
        )}
      </div>

      {occupants.length === 0 ? (
        <p className="text-sm text-on-surface-variant">
          Add the other adults living here to keep their ID checks with the lease.
        </p>
      ) : (
        <ul className="divide-y divide-outline-variant/10">
          {occupants.map((o) => (
            <li key={o.id} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-on-surface">{o.full_name}</p>
                <p className="text-xs text-on-surface-variant break-words">
                  {o.id_check_status === "verified" ? (
                    <>
                      {o.name_on_id
                        ? `Name on ID: ${o.name_on_id}`
                        : "Check the name on the ID in Stripe"}
                      {o.id_verified_at && (
                        <>
                          {" · "}
                          <DateDisplay date={o.id_verified_at} format="medium" />
                        </>
                      )}
                    </>
                  ) : (
                    `Link reference: ${o.id_check_reference}`
                  )}
                </p>
              </div>
              <span
                className={`flex-shrink-0 px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${STATUS[o.id_check_status].style}`}
              >
                {STATUS[o.id_check_status].label}
              </span>
            </li>
          ))}
        </ul>
      )}

      <form
        className="flex flex-col sm:flex-row gap-3 mt-5"
        onSubmit={(e) => {
          e.preventDefault();
          run("add", () => addOccupant(leaseId, name), "Added to the lease");
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={120}
          aria-label="Full name of another adult"
          placeholder="Full name"
          className="flex-1 bg-surface-container-highest/50 rounded-xl px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-secondary"
        />
        <button
          type="submit"
          disabled={busy !== null}
          className="px-5 py-2.5 rounded-xl bg-primary text-on-primary text-sm font-bold disabled:opacity-50"
        >
          {busy === "add" ? "Adding..." : "Add person"}
        </button>
      </form>
    </div>
  );
}
