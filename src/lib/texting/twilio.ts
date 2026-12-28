const API = "https://api.twilio.com/2010-04-01/Accounts";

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

async function call(path: string, body?: URLSearchParams) {
  const { sid, token } = config()!;
  const response = await fetch(`${API}/${sid}/${path}`, {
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

export async function sendSms(to: string, body: string): Promise<SendResult> {
  const settings = config();
  if (!settings) return { state: "refused", error: "Twilio isn't set up yet", optedOut: false };
  try {
    const { ok, data } = await call(
      "Messages.json",
      new URLSearchParams({ To: to, ...settings.from, Body: body })
    );
    if (ok) return { state: "accepted", sid: data.sid, status: data.status };
    const optedOut = data.code === OPTED_OUT;
    return {
      state: "refused",
      error: optedOut ? "They replied STOP, so they can't be texted" : (data.message ?? "Twilio refused the text"),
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
