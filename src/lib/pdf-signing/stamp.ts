import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import {
  answerOf,
  ALBERTA_TIME,
  CONSENT_TEXT,
  LANDLORD_REPORT_CONSENT,
  REPORT_CONSENT,
  formatDate,
  type Signer,
  type SigningEvent,
  type SigningRequest,
} from "./types";

const INK = rgb(0.1, 0.1, 0.12);
const GREY = rgb(0.4, 0.4, 0.43);

function formatDateTime(iso: string | null) {
  if (!iso) return "Not recorded";
  const local = new Date(iso).toLocaleString("en-CA", {
    dateStyle: "long",
    timeStyle: "medium",
    timeZone: ALBERTA_TIME,
  });
  return `${local} Alberta time (${new Date(iso).toISOString()})`;
}

/** The built-in PDF fonts only cover Western European characters. */
export function encodable(text: string, font: PDFFont) {
  return Array.from(text.normalize("NFC").replace(/\s/g, " "))
    .map((char) => {
      try {
        font.encodeText(char);
        return char;
      } catch {
        return "?";
      }
    })
    .join("");
}

export function wrap(text: string, font: PDFFont, size: number, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of encodable(text, font).split(" ")) {
    let rest = word;
    const joined = line ? `${line} ${rest}` : rest;
    if (font.widthOfTextAtSize(joined, size) <= width) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    while (font.widthOfTextAtSize(rest, size) > width) {
      let end = rest.length;
      while (font.widthOfTextAtSize(rest.slice(0, end), size) > width) end--;
      lines.push(rest.slice(0, end));
      rest = rest.slice(end);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines;
}

/** A picture that can't be drawn must fail before signing, not when the signed PDF is made. */
export async function drawable(image: string) {
  try {
    const picture = await (await PDFDocument.create()).embedPng(image);
    return picture.width <= 2000 && picture.height <= 1000;
  } catch {
    return false;
  }
}

/** Throws a message meant for the landlord when the PDF can't be signed here. */
export async function openForSigning(bytes: Uint8Array) {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes);
  } catch {
    throw new Error("This PDF can't be opened. It may be damaged or password protected.");
  }
  if (doc.getPages().some((page) => page.getRotation().angle % 360 !== 0)) {
    throw new Error("This PDF has rotated pages. Print it to a new PDF and upload that one.");
  }
  return doc;
}

/** Null for events that only matter to the landlord, such as a failed email. */
function describe(event: SigningEvent, signers: Signer[]) {
  const signer = signers.find((s) => s.id === event.signer_id);
  const who = signer && `${signer.name} (${signer.role})`;
  const from = event.ip_address ? ` from IP address ${event.ip_address}` : "";
  switch (event.action) {
    case "created":
      return "Document uploaded and signing started";
    case "link_emailed":
      return `Signing link emailed to ${who} at ${event.detail}`;
    case "link_texted":
      return `Signing link texted to ${who} at ${event.detail}`;
    case "opened":
      return `${who} opened the document${from}`;
    case "signed":
      return `${who} signed${from}`;
    default:
      return null;
  }
}

/** Draws every signature and date on the original, then adds the audit log. */
export async function buildSignedPdf(
  original: Uint8Array,
  request: SigningRequest,
  signers: Signer[],
  events: SigningEvent[]
) {
  const doc = await openForSigning(original);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  const images = new Map(
    await Promise.all(
      signers.map(
        async (s) =>
          [
            s.id,
            {
              signature: await doc.embedPng(s.signature_image!),
              initials: s.initials_image ? await doc.embedPng(s.initials_image) : null,
            },
          ] as const
      )
    )
  );

  for (const signer of signers) {
    for (const field of signer.fields) {
      const page = pages[field.page];
      const box = page.getCropBox();
      const w = field.w * box.width;
      const h = field.h * box.height;
      const x = box.x + field.x * box.width;
      const y = box.y + box.height - field.y * box.height - h;
      const answer = answerOf(signer);
      if (field.type === "agree" || field.type === "disagree") {
        if (answer?.agreed === (field.type === "agree")) {
          const cross = { thickness: 1.4, color: INK };
          page.drawLine({ start: { x: x + 1.5, y: y + 1.5 }, end: { x: x + w - 1.5, y: y + h - 1.5 }, ...cross });
          page.drawLine({ start: { x: x + 1.5, y: y + h - 1.5 }, end: { x: x + w - 1.5, y: y + 1.5 }, ...cross });
        }
      } else if (field.type === "reasons") {
        if (!answer?.reasons) continue;
        let size = 10;
        let lines = wrap(answer.reasons, font, size, w - 8);
        while (lines.length * size * 1.25 > h - 6 && size > 3) {
          size -= 0.5;
          lines = wrap(answer.reasons, font, size, w - 8);
        }
        lines.forEach((text, i) =>
          page.drawText(text, { x: x + 4, y: y + h - 2 - (i + 1) * size * 1.25, size, font, color: INK })
        );
      } else if (field.type !== "date") {
        const image = images.get(signer.id)![field.type];
        if (!image) throw new Error(`${signer.name}'s ${field.type} is missing`);
        const { width, height } = image.scaleToFit(w, h);
        page.drawImage(image, { x, y, width, height });
      } else {
        const text = formatDate(signer.signed_at!);
        const size = Math.min(11, h * 0.7, (11 * w) / font.widthOfTextAtSize(text, 11));
        page.drawText(text, { x, y: y + h * 0.2, size, font, color: INK });
      }
    }
  }

  let page = doc.addPage([612, 792]);
  let y = 730;
  const line = (text: string, options: { size?: number; heading?: boolean; grey?: boolean } = {}) => {
    const size = options.size ?? 9.5;
    const face = options.heading ? bold : font;
    for (const part of wrap(text, face, size, 492)) {
      if (y < 60) {
        page = doc.addPage([612, 792]);
        y = 730;
      }
      page.drawText(part, { x: 60, y, size, font: face, color: options.grey ? GREY : INK });
      y -= size * 1.5;
    }
  };

  line("Audit log", { size: 18, heading: true });
  y -= 6;
  line(`Document: ${request.title}`);
  line(`Reference: ${request.id}`);
  line(`SHA-256 of the document before signing: ${request.original_sha256}`);
  line(`Sent: ${formatDateTime(request.created_at)}`);

  for (const signer of signers) {
    if (y < 260) {
      page = doc.addPage([612, 792]);
      y = 730;
    }
    y -= 16;
    line(`${signer.role === "landlord" ? "Landlord" : "Tenant"}: ${signer.name}`, {
      size: 12,
      heading: true,
    });
    const image = images.get(signer.id)!.signature;
    const size = image.scaleToFit(170, 44);
    page.drawImage(image, { x: 60, y: y - size.height + 6, width: size.width, height: size.height });
    y -= size.height + 8;
    line(`Signed as: ${signer.signed_name}`);
    if (signer.invited_at) {
      line(`Signing link emailed to: ${signer.email}, ${formatDateTime(signer.invited_at)}`);
      line(`First opened: ${formatDateTime(signer.viewed_at)}`);
    } else {
      line(`Signed while logged in to TenantPorch as: ${signer.email}`);
    }
    line(`Signed: ${formatDateTime(signer.signed_at)}`);
    const answer = answerOf(signer);
    if (answer) {
      line(answer.agreed ? "Agreed with the report" : `Disagreed with the report: ${answer.reasons}`);
    }
    line(`IP address: ${signer.ip_address ?? "Not recorded"}`);
    line(`Browser: ${signer.user_agent ?? "Not recorded"}`);
  }

  y -= 16;
  line("History", { size: 12, heading: true });
  for (const event of events) {
    const text = describe(event, signers);
    if (text) line(`${formatDateTime(event.created_at)}: ${text}`);
  }

  y -= 16;
  const report = signers.some((signer) => signer.fields.some((field) => field.type === "agree"));
  line(
    report
      ? `The tenant agreed to this statement before signing: "${REPORT_CONSENT}" The landlord agreed to this one: "${LANDLORD_REPORT_CONSENT}"`
      : `Each signer agreed to this statement before signing: "${CONSENT_TEXT}"`,
    { grey: true }
  );
  const texted = events.some((event) => event.action === "link_texted");
  line(
    `Each signer${signers.some((s) => !s.invited_at) ? " who was not logged in to TenantPorch" : ""} used a private link sent only to the email address${texted ? " or mobile number" : ""} shown. TenantPorch did not check photo ID as part of signing.`,
    { grey: true }
  );

  return doc.save();
}
