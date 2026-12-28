import type { RequestWithSigners } from "@/lib/pdf-signing/service";
import { ALBERTA_TIME, type Signer } from "@/lib/pdf-signing/types";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-CA", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: ALBERTA_TIME,
  });

function nextStep(request: RequestWithSigners, signer: Signer) {
  if (request.signers.some((s) => s.status !== "signed")) {
    return "You'll get the signed PDF and its audit log by email once everyone has signed. You can close this page.";
  }
  if (request.status !== "completed") {
    return "Everyone has signed. The signed PDF is being prepared and will be emailed to you.";
  }
  return signer.email_error
    ? "Everyone has signed, but the signed PDF couldn't be emailed to you. Please ask your landlord to send it again."
    : `Everyone has signed. The signed PDF and its audit log have been emailed to ${signer.email}.`;
}

/** Shown right after signing, and whenever the signer opens their link again. */
export function SignedStatus({ request, signer }: { request: RequestWithSigners; signer: Signer }) {
  const complete = request.signers.every((s) => s.status === "signed");
  return (
    <section
      role="status"
      className="mx-auto max-w-md space-y-5 rounded-2xl bg-surface-container-lowest p-8 text-center shadow-ambient-sm"
    >
      <div
        aria-hidden
        className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#1f7a4d] text-3xl font-bold text-white"
      >
        ✓
      </div>
      <div className="space-y-1">
        <h1 className="font-headline text-2xl font-extrabold text-primary">
          {complete ? "Signed by everyone" : "You've signed"}
        </h1>
        <p className="font-semibold text-on-surface">{request.title}</p>
      </div>
      <ul className="divide-y divide-black/10 rounded-xl bg-surface-container-low px-4 text-left text-sm">
        {request.signers.map((s) => (
          <li key={s.id} className="py-3">
            <span className="font-semibold text-on-surface">{s.name}</span>{" "}
            <span className="text-on-surface-variant">({s.role})</span>
            <span className={`block ${s.signed_at ? "text-[#1f7a4d]" : "text-on-surface-variant"}`}>
              {s.signed_at ? `✓ Signed ${when(s.signed_at)}` : "Not signed yet"}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-on-surface-variant">{nextStep(request, signer)}</p>
    </section>
  );
}
