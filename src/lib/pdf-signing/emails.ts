import { Resend } from "resend";
import { ALBERTA_TIME } from "./types";

const FROM = "TenantPorch <noreply@tenantporch.com>";

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!
  );

function layout(heading: string, paragraphs: string[], button?: { label: string; url: string }) {
  const text = (html: string) =>
    `<p style="color:#45464e;font-size:15px;line-height:1.6;margin:0 0 14px;">${html}</p>`;
  return `<div style="font-family:Inter,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:32px 24px;">
<h1 style="color:#273f4f;font-size:22px;margin:0 0 16px;">${escapeHtml(heading)}</h1>
${paragraphs.map((p) => text(escapeHtml(p))).join("\n")}
${
  button
    ? `<p style="margin:24px 0;"><a href="${escapeHtml(button.url)}" style="background:#e8732c;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none;padding:13px 26px;border-radius:10px;display:inline-block;">${escapeHtml(button.label)}</a></p>
${text(`If the button doesn't work, open this link:<br><a href="${escapeHtml(button.url)}" style="color:#273f4f;word-break:break-all;">${escapeHtml(button.url)}</a>`)}`
    : ""
}
</div>`;
}

/**
 * Unlike the app's other emails, these are never BCC'd: the link is what shows
 * that the signer, and nobody else, signed.
 */
async function send(message: {
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  attachments?: { filename: string; content: Buffer }[];
}) {
  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const { error } = await resend.emails.send({ from: FROM, ...message });
    return error ? error.message : null;
  } catch (error) {
    return error instanceof Error ? error.message : "The email could not be sent";
  }
}

/** Returns an error message, or null when the email was accepted. */
export function sendSigningLink(input: {
  to: string;
  name: string;
  title: string;
  landlordName: string;
  landlordEmail: string;
  url: string;
  expiresAt: string;
  othersSigned: boolean;
}) {
  const expires = new Date(input.expiresAt).toLocaleDateString("en-CA", {
    dateStyle: "long",
    timeZone: ALBERTA_TIME,
  });
  return send({
    to: input.to,
    replyTo: input.landlordEmail,
    subject: `Please sign: ${input.title}`,
    html: layout(
      "Your signature is needed",
      [
        `Hi ${input.name},`,
        input.othersSigned
          ? `"${input.title}" has been signed by everyone before you and is ready for your signature.`
          : `${input.landlordName} has sent you "${input.title}" to read and sign online. You don't need an account.`,
        `This link is only for you, so please don't forward it. It works until ${expires}.`,
        "Once everyone has signed, you'll get the signed PDF by email.",
      ],
      { label: "Read and sign", url: input.url }
    ),
  });
}

export function sendSignedCopy(input: {
  to: string;
  name: string;
  title: string;
  landlordEmail: string;
  notes: string[];
  filename: string;
  pdf: Buffer;
}) {
  return send({
    to: input.to,
    replyTo: input.landlordEmail,
    subject: `Signed: ${input.title}`,
    html: layout("Everyone has signed", [
      `Hi ${input.name},`,
      `The signed copy of "${input.title}" is attached. The audit log at the end shows who signed, and when the document was sent, opened and signed. Please keep it for your records.`,
      ...input.notes,
    ]),
    attachments: [{ filename: input.filename, content: input.pdf }],
  });
}

/** Passes a text or WhatsApp message someone sent to the portal's number on to the landlord. */
export function sendTextReply(input: {
  to: string;
  title: string;
  channel: "sms" | "whatsapp";
  /** Null when WhatsApp hides it. */
  phone: string | null;
  /** The number is hidden and nobody has said whose it is. */
  unknown: boolean;
  body: string;
  stopped: boolean;
  missing: number;
  attachments: { filename: string; content: Buffer }[];
  button: { label: string; url: string };
}) {
  return send({
    to: input.to,
    subject: input.title,
    html: layout(
      input.title,
      [
        ...(input.body ? input.body.split(/\n+/) : []),
        ...(input.attachments.length ? ["The pictures they sent are attached."] : []),
        ...(input.missing ? ["A picture they sent couldn't be attached. You can see it in Twilio's message log."] : []),
        ...(input.unknown
          ? [
              input.stopped
                ? "They want messages to stop, but WhatsApp hides their number. Choose who it is on the Texts and WhatsApp page, and the portal will stop messaging them."
                : "WhatsApp hides their number, so the portal doesn't know who this is. If it's a tenant, choose their name on the Texts and WhatsApp page.",
            ]
          : input.stopped
            ? ["They opted out, so the portal can't message them until they reply START."]
            : []),
        `Sent by ${input.channel === "whatsapp" ? "WhatsApp" : "text"} from ${input.phone ?? "a hidden number"}. Answering this email won't reach them, so please reply from the portal.`,
      ],
      input.button
    ),
    attachments: input.attachments,
  });
}
