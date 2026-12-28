import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { InspectionWizard } from "@/components/inspections/wizard";
import { ReopenButton } from "@/components/inspections/reopen-button";
import { RequestActions } from "@/components/pdf-signing/request-actions";
import { getInspection } from "@/lib/inspections/service";
import { currentLandlord } from "@/lib/pdf-signing/service";
import { ALBERTA_TIME } from "@/lib/pdf-signing/types";

export const dynamic = "force-dynamic";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short", timeZone: ALBERTA_TIME });

export default async function InspectionPage({ params }: { params: { id: string } }) {
  const landlord = await currentLandlord();
  if (!landlord) redirect("/login");
  const inspection = await getInspection(params.id, landlord.id);
  if (!inspection) notFound();
  const { request, sending } = inspection;

  if (!request && !sending) {
    return (
      <InspectionWizard
        id={inspection.id}
        premises={inspection.lease.premises}
        landlord={`${landlord.first_name} ${landlord.last_name}`.trim()}
        tenants={inspection.lease.tenants}
        initial={inspection.data}
      />
    );
  }

  const next = request?.signers.find((signer) => !signer.signed_at);
  const tenantSigned = request?.signers.some((signer) => signer.role === "tenant" && signer.signed_at);
  return (
    <section className="mx-auto max-w-2xl space-y-6 pb-24">
      <Link href="/admin/inspections" className="text-sm font-semibold text-primary underline">
        All inspections
      </Link>
      <div>
        <h1 className="font-headline text-2xl font-extrabold text-primary">Move-in inspection</h1>
        <p className="text-sm text-on-surface-variant">{inspection.lease.premises}</p>
      </div>
      <div className="space-y-4 rounded-2xl bg-surface-container-lowest p-6 shadow-ambient-sm">
        {!request ? (
          <p className="text-sm">
            This report is being sent. If this page still says so in a minute, sending was cut off: choose
            &quot;Change the report&quot; and send it again.
          </p>
        ) : (
          <>
            <ul className="space-y-3 text-sm">
              {request.signers.map((signer) => (
                <li key={signer.id}>
                  <span className="font-semibold">{signer.name}</span> ({signer.role}, {signer.email}):{" "}
                  {signer.signed_at
                    ? `signed ${when(signer.signed_at)}`
                    : signer.viewed_at
                      ? `opened ${when(signer.viewed_at)}, not signed yet`
                      : signer.invited_at
                        ? `link sent ${when(signer.invited_at)}, not opened yet`
                        : "gets a link after the person before them signs"}
                  {signer.report_agreed === true && <span className="block">Agreed with the report</span>}
                  {signer.report_agreed === false && (
                    <span className="mt-1 block rounded-xl bg-error-container px-4 py-3 text-on-error-container">
                      Disagreed with the report: {signer.report_reasons}
                    </span>
                  )}
                  {signer.email_error && (
                    <span className="block text-error">Their last email wasn&apos;t sent: {signer.email_error}</span>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-4">
              <a
                href={`/api/signing/requests/${request.id}/file`}
                target="_blank"
                rel="noreferrer"
                className="text-sm font-semibold text-primary underline"
              >
                {request.signed_path ? "Open the signed report" : "Open the report"}
              </a>
              <RequestActions
                id={request.id}
                sendLabel={
                  request.status === "completed"
                    ? "Email the signed copy again"
                    : !next
                      ? "Make the signed copy"
                      : new Date(request.expires_at) > new Date()
                        ? `Email ${next.name} a new link`
                        : null
                }
                canCancel={false}
              />
            </div>
          </>
        )}
        {!tenantSigned && <ReopenButton id={inspection.id} />}
      </div>
    </section>
  );
}
