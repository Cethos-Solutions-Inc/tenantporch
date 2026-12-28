import type { NextRequest } from "next/server";
import { receiveReply } from "@/lib/texting/replies";
import { isFromTwilio } from "@/lib/texting/twilio";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const escapeXml = (text: string) =>
  text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);

/** Twilio calls this for every text and WhatsApp message sent to the portal's number. */
export async function POST(request: NextRequest) {
  const fields = Object.fromEntries(new URLSearchParams(await request.text()));
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const protocol = request.headers.get("x-forwarded-proto") ?? "https";
  const url = `${protocol}://${host}${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (!isFromTwilio(url, fields, request.headers.get("x-twilio-signature"))) {
    return new Response("Forbidden", { status: 403 });
  }
  let answer: string | null;
  try {
    answer = await receiveReply(fields);
  } catch (error) {
    console.error("Text reply not saved", fields.MessageSid, error);
    return new Response("The text could not be saved", { status: 500 });
  }
  // An empty answer tells Twilio not to send anything back.
  const xml = answer ? `<Response><Message>${escapeXml(answer)}</Message></Response>` : "<Response/>";
  return new Response(xml, { headers: { "Content-Type": "text/xml" } });
}
