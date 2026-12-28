import Link from "next/link";
import { StartButton } from "@/components/inspections/start-button";
import type { listInspections } from "@/lib/inspections/service";

type Row = Awaited<ReturnType<typeof listInspections>>[number];

function status({ id, request }: Row) {
  if (!id) return "Not started";
  if (!request) return "In progress";
  const against = request.signers.filter((signer) => signer.report_agreed === false);
  if (against.length) return `Signed, but ${against.map((signer) => signer.name).join(" and ")} disagreed`;
  if (request.status === "completed") return "Signed by everyone";
  const next = request.signers.find((signer) => !signer.signed_at);
  return next ? `Waiting for ${next.name} to sign` : "Signed, but the signed copy isn't ready";
}

/** One card per lease. On a property's own page the address is left out. */
export function InspectionRows({ rows, onProperty = false }: { rows: Row[]; onProperty?: boolean }) {
  if (rows.length === 0) {
    return (
      <p className="rounded-2xl bg-surface-container-lowest p-8 text-center text-sm text-on-surface-variant">
        Add a lease first. Its inspection will show up here.
      </p>
    );
  }
  return rows.map((row) => {
    const tenants = row.lease.tenants.map((tenant) => tenant.name).join(", ") || "No tenant on this lease yet";
    return (
      <article
        key={row.lease.id}
        className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl ${
          onProperty ? "bg-surface-container-low p-5" : "bg-surface-container-lowest p-6 shadow-ambient-sm"
        }`}
      >
        <div className="min-w-0">
          <h3 className="font-bold text-on-surface">{onProperty ? tenants : row.lease.premises}</h3>
          {!onProperty && <p className="text-sm text-on-surface-variant">{tenants}</p>}
          <p className="mt-1 text-sm font-semibold text-primary">{status(row)}</p>
        </div>
        {row.id ? (
          <Link
            href={`/admin/inspections/${row.id}`}
            className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-on-primary"
          >
            {row.request ? "Open" : "Continue"}
          </Link>
        ) : (
          <StartButton leaseId={row.lease.id} />
        )}
      </article>
    );
  });
}
