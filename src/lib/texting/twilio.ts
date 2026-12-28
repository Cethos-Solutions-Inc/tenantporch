import { createHmac, timingSafeEqual } from "crypto";

const API = "https://api.twilio.com/2010-04-01/Accounts";
const CONTENT_API = "https://content.twilio.com/v1/ContentAndApprovals?PageSize=200";

export type Channel = "sms" | "whatsapp";
export type Content = { body: string } | { templateSid: string; variables: Record<string, string> };

/** A phone number, or the ID of a Twilio messaging service. */
function sender(): { From: string } | { MessagingServiceSid: string } | null {
  const value = process.env.TWILIO_FROM_NUMBER?.trim() ?? "";
  if (/^MG[0-9a-f]{32}$/i.test(value)) return { MessagingServiceSid: value };
  const phone = normalizePhone(value);
  return phone ? { From: phone } : null;
}

function config() {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const from = sender();
  return sid && token && from ? { sid, token, from } : null;
}

export const isTwilioConfigured = () => config() !== null;

/** WhatsApp is registered on the same phone number that sends the texts. */
export function isWhatsAppConfigured() {
  const settings = config();
  return settings !== null && "From" in settings.from;
}

/** What to fix before texts can go out. Names settings, never their values. */
export function twilioProblems() {
  const problems = (["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"] as const)
    .filter((name) => !process.env[name]?.trim())
    .map((name) => `${name} is missing or empty.`);
  if (process.env.TWILIO_FROM_NUMBER?.trim() && !sender()) {
    problems.push("TWILIO_FROM_NUMBER isn't a Canadian or US phone number, like +14035550123.");
  }
  return problems;
}

/** Turns a Canadian or US number, however it was typed, into +1XXXXXXXXXX. */
export function normalizePhone(input: string) {
  const digits = input.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? `+1${digits}` : null;
}

/**
 * WhatsApp's ID for someone, such as CA.1168518182450746. It stands in for the
 * phone number when WhatsApp hides that. It is only used for our own number and
 * changes if they change theirs.
 */
export function whatsAppId(input: string | null | undefined) {
  const id = (input ?? "").trim().replace(/^whatsapp:/, "");
  return /^[A-Z]{2}(\.ENT)?\.[A-Za-z0-9]{1,128}$/.test(id) ? id : null;
}

async function call(path: string, body?: URLSearchParams) {
  return request(`${API}/${config()!.sid}/${path}`, body);
}

async function request(url: string, body?: URLSearchParams) {
  const { sid, token } = config()!;
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}` },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  return { ok: response.ok, data: await response.json() };
}

export type SendResult =
  | { state: "accepted"; sid: string; status: string }
  | { state: "refused"; error: string; optedOut: boolean }
  /** Twilio didn't answer, so the text may or may not have gone out. */
  | { state: "unknown"; error: string };

/** Twilio's code for a number that replied STOP. */
const OPTED_OUT = 21610;

export async function sendMessage(to: string, content: Content, channel: Channel): Promise<SendResult> {
  const settings = config();
  if (!settings || (channel === "whatsapp" && !("From" in settings.from))) {
    return { state: "refused", error: "Twilio isn't set up yet", optedOut: false };
  }
  const address = (phone: string) => (channel === "whatsapp" ? `whatsapp:${phone}` : phone);
  const from = "From" in settings.from ? { From: address(settings.from.From) } : settings.from;
  const message: Record<string, string> =
    "body" in content
      ? { Body: content.body }
      : { ContentSid: content.templateSid, ContentVariables: JSON.stringify(content.variables) };
  try {
    const { ok, data } = await call(
      "Messages.json",
      new URLSearchParams({ To: address(to), ...from, ...message })
    );
    if (ok) return { state: "accepted", sid: data.sid, status: data.status };
    const optedOut = data.code === OPTED_OUT;
    return {
      state: "refused",
      error: optedOut ? "They replied STOP, so they can't be messaged" : (data.message ?? "Twilio refused the message"),
      optedOut,
    };
  } catch {
    return { state: "unknown", error: "Twilio didn't answer, so this may not have been sent" };
  }
}

/** The latest delivery status, or null when it can't be read right now. */
export async function fetchSmsStatus(sid: string) {
  if (!config()) return null;
  try {
    const { ok, data } = await call(`Messages/${encodeURIComponent(sid)}.json`);
    if (!ok) return null;
    const code = data.error_code ? ` (Twilio error ${data.error_code})` : "";
    return {
      status: data.status as string,
      error: code ? `${data.error_message ?? "Not delivered"}${code}` : null,
    };
  } catch {
    return null;
  }
}

/** Every message template in the Twilio account, or null when they can't be read. */
export async function fetchTemplates() {
  if (!isWhatsAppConfigured()) return null;
  try {
    const { ok, data } = await request(CONTENT_API);
    if (!ok) return null;
    return (
      data.contents as {
        sid: string;
        friendly_name: string;
        approval_requests?: { status?: string; rejection_reason?: string };
      }[]
    ).map((template) => ({
      sid: template.sid,
      name: template.friendly_name,
      status: template.approval_requests?.status ?? "unsubmitted",
      reason: template.approval_requests?.rejection_reason || null,
    }));
  } catch {
    return null;
  }
}

/**
 * Whether a request really came from Twilio: it signs the address it calls
 * and every field with the account's auth token.
 */
export function isFromTwilio(url: string, fields: Record<string, string>, signature: string | null) {
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!token || !signature) return false;
  const signed = Object.keys(fields)
    .sort()
    .reduce((text, key) => text + key + fields[key], url);
  const expected = createHmac("sha1", token).update(signed, "utf8").digest();
  const given = Buffer.from(signature, "base64");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** A picture sent by text, ready to attach to an email, or null. */
export async function fetchPicture(url: string | undefined, type: string | undefined, name: string) {
  if (!url) return null;
  try {
    const login = `${process.env.TWILIO_ACCOUNT_SID?.trim()}:${process.env.TWILIO_AUTH_TOKEN?.trim()}`;
    const response = await fetch(url, {
      headers: { Authorization: `Basic ${Buffer.from(login).toString("base64")}` },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const ending = type?.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "bin";
    return { filename: `${name}.${ending}`, content: Buffer.from(await response.arrayBuffer()) };
  } catch {
    return null;
  }
}
