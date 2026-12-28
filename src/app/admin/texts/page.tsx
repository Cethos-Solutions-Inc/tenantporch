import Link from "next/link";
import { redirect } from "next/navigation";
import { AnswerText, TextsPanel, WhoIsThis } from "@/components/texting/texts-panel";
import { ALBERTA_TIME } from "@/lib/pdf-signing/types";
import { currentLandlord } from "@/lib/pdf-signing/service";
import { listReplies } from "@/lib/texting/replies";
import { getSettings, hasTexting, listTenants, listTexts, type TextMessage } from "@/lib/texting/service";
import { isWhatsAppConfigured, twilioProblems, whatsAppId } from "@/lib/texting/twilio";
import { templateStatuses } from "@/lib/texting/whatsapp";

export const dynamic = "force-dynamic";

const KINDS: Record<TextMessage["kind"], string> = {
  documents: "Document",
  rent: "Rent or bill",
  updates: "Update",
  custom: "Your message",
  test: "Test",
};

const STATUSES: Record<string, string> = {
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  undelivered: "Not delivered",
  failed: "Not sent",
  unknown: "May not have been sent",
};

const number = (phone: string) => (whatsAppId(phone) ? "number hidden" : phone);
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short", timeZone: ALBERTA_TIME });

export default async function TextsPage() {
  const landlord = await currentLandlord();
  if (!landlord) redirect("/login");

  const header = (
    <div>
      <h1 className="font-headline text-3xl font-extrabold text-primary">Texts and WhatsApp</h1>
      <p className="text-sm text-on-surface-variant">Message tenants about documents, rent and updates.</p>
    </div>
  );
  if (!(await hasTexting(landlord.id))) {
    return (
      <section className="mx-auto max-w-4xl space-y-6 pb-24">
        {header}
        <p className="rounded-2xl bg-surface-container-lowest p-8 text-center text-sm text-on-surface-variant">
          Texting is an add-on.{" "}
          <Link href="/admin/plan" className="font-semibold text-primary underline">
            See your plan
          </Link>
        </p>
      </section>
    );
  }

  const [settings, tenants, sent, replies, templates] = await Promise.all([
    getSettings(landlord.id),
    listTenants(landlord.id),
    listTexts(landlord.id),
    listReplies(landlord.id),
    isWhatsAppConfigured() ? templateStatuses() : null,
  ]);
  const texts = [
    ...sent.map((text) => ({ ...text, reply: false as const })),
    ...replies.map((text) => ({ ...text, reply: true as const })),
  ].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  // Asked once for each hidden number, on its latest message.
  const hidden = new Map(
    [...replies].reverse().flatMap((reply) => (whatsAppId(reply.from_phone) ? [[reply.from_phone, reply.id]] : []))
  );
  return (
    <section className="mx-auto max-w-4xl space-y-6 pb-24">
      {header}
      <TextsPanel problems={twilioProblems()} settings={settings} tenants={tenants} templates={templates} />
      <div className="space-y-4 rounded-2xl bg-surface-container-lowest p-6 shadow-ambient-sm">
        <h2 className="font-bold text-on-surface">Latest messages</h2>
        {texts.length === 0 && <p className="text-sm text-on-surface-variant">Nothing has been sent yet.</p>}
        <ul className="divide-y divide-outline-variant/20">
          {texts.map((text) =>
            text.reply ? (
              <li key={text.id} className="my-2 space-y-1 rounded-xl bg-surface-container-low p-4 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-on-surface">
                    From {text.from_name ?? (text.profile_name ? `"${text.profile_name}"` : whatsAppId(text.from_phone) ? "someone" : "an unknown number")}{" "}
                    <span className="font-normal text-on-surface-variant">{number(text.from_phone)}</span>
                  </span>
                  <span className="text-on-surface-variant">{text.channel === "whatsapp" ? "WhatsApp" : "Text"}, received {when(text.created_at)}</span>
                </div>
                <p className="whitespace-pre-line break-words text-on-surface">{text.body}</p>
                {text.pictures > 0 && (
                  <p className="text-on-surface-variant">
                    {text.pictures === 1 ? "1 picture" : `${text.pictures} pictures`}, sent to your email.
                  </p>
                )}
                {text.email_error && <p className="text-error">Not emailed to you: {text.email_error}</p>}
                {hidden.get(text.from_phone) === text.id && (
                  <WhoIsThis replyId={text.id} tenantId={text.tenant_id} tenants={tenants} />
                )}
                <AnswerText replyId={text.id} name={text.from_name ?? number(text.from_phone)} />
              </li>
            ) : (
              <li key={text.id} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-on-surface">
                    {text.to_name} <span className="font-normal text-on-surface-variant">{number(text.to_phone)}</span>
                  </span>
                  <span className="text-on-surface-variant">
                    {text.channel === "whatsapp" ? "WhatsApp" : "Text"}, {KINDS[text.kind].toLowerCase()}, {when(text.created_at)}
                  </span>
                </div>
                <p className="whitespace-pre-line break-words text-on-surface-variant">{text.body}</p>
                <p className={text.error ? "text-error" : "text-on-surface-variant"}>
                  {STATUSES[text.status] ?? "On its way"}
                  {text.error && `: ${text.error}`}
                </p>
              </li>
            )
          )}
        </ul>
      </div>
    </section>
  );
}
