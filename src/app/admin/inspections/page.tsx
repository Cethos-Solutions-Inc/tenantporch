import Link from "next/link";
import { redirect } from "next/navigation";
import { StartButton } from "@/components/inspections/start-button";
import { listInspections } from "@/lib/inspections/service";
import { currentLandlord } from "@/lib/pdf-signing/service";

export const dynamic = "force-dynamic";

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

export default async function InspectionsPage() {
  const landlord = await currentLandlord();
  if (!landlord) redirect("/login");
  const rows = await listInspections(landlord.id);

  return (
    <section className="mx-auto max-w-3xl space-y-6 pb-24">
      <div>
        <h1 className="font-headline text-3xl font-extrabold text-primary">Move-in inspections</h1>
        <p className="text-sm text-on-surface-variant">
          Walk through with the tenant, one item at a time, and take photos as you go. You sign at the end, then
          the tenant gets the PDF by email to sign.
        </p>
      </div>
      {rows.length === 0 && (
        <p className="rounded-2xl bg-surface-container-lowest p-8 text-center text-sm text-on-surface-variant">
          Add a lease first. Its inspection will show up here.
        </p>
      )}
      {rows.map((row) => (
        <article
          key={row.lease.id}
          className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-surface-container-lowest p-6 shadow-ambient-sm"
        >
          <div className="min-w-0">
            <h2 className="font-bold text-on-surface">{row.lease.premises}</h2>
            <p className="text-sm text-on-surface-variant">
              {row.lease.tenants.map((tenant) => tenant.name).join(", ") || "No tenant on this lease yet"}
            </p>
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
      ))}
    </section>
  );
}
