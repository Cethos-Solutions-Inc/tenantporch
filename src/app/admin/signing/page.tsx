import Link from "next/link";
import { redirect } from "next/navigation";
import { RequestActions } from "@/components/pdf-signing/request-actions";
import { currentLandlord, listRequests, listUnfiled, type RequestWithSigners } from "@/lib/pdf-signing/service";
import { ALBERTA_TIME, type Signer } from "@/lib/pdf-signing/types";

export const dynamic = "force-dynamic";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: ALBERTA_TIME,
  });

function signerStatus(signer: Signer) {
  if (signer.signed_at) return `Signed ${when(signer.signed_at)}`;
  if (signer.status === "waiting") return "Gets a link after the tenant signs";
  if (signer.viewed_at) return `Opened ${when(signer.viewed_at)}, not signed yet`;
  const texted = signer.phone && !signer.text_error;
  if (signer.email_error && !texted) return "Has no working link yet";
  return `Link ${signer.email_error ? "texted" : "emailed"} ${when(signer.invited_at!)}, not opened yet`;
}

function requestStatus(request: RequestWithSigners) {
  if (request.status !== "sent") return request.status === "completed" ? "Signed by everyone" : "Cancelled";
  if (request.signers.every((signer) => signer.signed_at)) return "Signed, but the signed copy isn't ready";
  return new Date(request.expires_at) < new Date() ? "Expired" : "Waiting for signatures";
}

function sendLabel(request: RequestWithSigners) {
  if (request.status === "cancelled") return null;
  if (request.status === "completed") return "Email the signed copy again";
  const next = request.signers.find((signer) => !signer.signed_at);
  if (!next) return "Make the signed copy";
  return new Date(request.expires_at) < new Date() ? null : `Email ${next.name} a new link`;
}

export default async function SigningPage() {
  const landlord = await currentLandlord();
  if (!landlord) redirect("/login");
  const [requests, unfiled] = await Promise.all([listRequests(landlord.id), listUnfiled(landlord.id)]);

  return (
    <section className="mx-auto max-w-4xl space-y-6 pb-24">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-headline text-3xl font-extrabold text-primary">Sign a PDF</h1>
          <p className="text-sm text-on-surface-variant">Send a finished PDF to a tenant, then sign it yourself.</p>
        </div>
        <Link href="/admin/signing/new" className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-on-primary">
          New document
        </Link>
      </div>
      {requests.length === 0 && (
        <p className="rounded-2xl bg-surface-container-lowest p-8 text-center text-sm text-on-surface-variant">
          Nothing has been sent for signing yet.
        </p>
      )}
      {requests.map((request) => (
        <article key={request.id} className="space-y-3 rounded-2xl bg-surface-container-lowest p-6 shadow-ambient-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-bold text-on-surface">{request.title}</h2>
            <p className="text-sm font-semibold text-primary">{requestStatus(request)}</p>
          </div>
          <ul className="space-y-1 text-sm text-on-surface-variant">
            {request.signers.map((signer) => (
              <li key={signer.id}>
                <span className="font-semibold text-on-surface">{signer.name}</span> ({signer.role}, {signer.email}):{" "}
                {signerStatus(signer)}
                {signer.email_error && (
                  <span className="block text-error">Their last email wasn&apos;t sent: {signer.email_error}</span>
                )}
                {signer.text_error && (
                  <span className="block text-error">Their last text wasn&apos;t sent: {signer.text_error}</span>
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
              {request.signed_path ? "Open the signed PDF" : "Open the PDF"}
            </a>
            <RequestActions
              id={request.id}
              sendLabel={sendLabel(request)}
              canFile={unfiled.includes(request.id)}
              canCancel={request.status === "sent" && !request.signers.every((signer) => signer.signed_at)}
            />
          </div>
        </article>
      ))}
    </section>
  );
}
