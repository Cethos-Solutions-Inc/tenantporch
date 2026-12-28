import { headers } from "next/headers";
import { SignForm } from "@/components/pdf-signing/sign-form";
import { Logo } from "@/components/shared/logo";
import { clientOf, openLink, recordView } from "@/lib/pdf-signing/service";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Sign a document — TenantPorch",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

const CLOSED = {
  invalid: ["This link doesn't work", "It may have been replaced by a newer email. Use the latest link you received, or ask your landlord for a new one."],
  expired: ["This link has expired", "Ask your landlord to send the document again."],
  cancelled: ["Signing was cancelled", "Your landlord cancelled this request. You don't need to do anything."],
  signed: ["You've already signed", "The signed PDF is emailed to you once everyone has signed."],
};

export default async function SignPdfPage({ params }: { params: { token: string } }) {
  const link = await openLink(params.token);
  if (link.state === "open") await recordView(link.signer, clientOf(headers()));

  return (
    <div className="min-h-screen bg-surface">
      <header className="bg-surface-container-lowest shadow-ambient-sm">
        <div className="mx-auto max-w-3xl px-4 py-4">
          <Logo height={28} />
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-2 py-6 sm:px-4 sm:py-8">
        {link.state === "open" ? (
          <>
            <div className="space-y-2 text-center">
              <h1 className="font-headline text-2xl font-extrabold text-primary">{link.request.title}</h1>
              <p className="text-sm text-on-surface-variant">
                For {link.signer.name} to sign as {link.signer.role}. Read every page, then tap Start and
                fill in each marked spot.
              </p>
            </div>
            <SignForm token={params.token} name={link.signer.name} fields={link.signer.fields} />
          </>
        ) : (
          <div className="mx-auto max-w-md rounded-2xl bg-surface-container-lowest p-10 text-center shadow-ambient-sm">
            <h1 className="font-headline text-xl font-bold text-on-surface">{CLOSED[link.state][0]}</h1>
            <p className="mt-2 text-sm text-on-surface-variant">{CLOSED[link.state][1]}</p>
          </div>
        )}
      </main>
    </div>
  );
}
