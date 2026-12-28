import { createClient } from "@supabase/supabase-js";
import { isFeatureAvailable } from "@/lib/feature-gates";
import {
  fetchSmsStatus,
  isTwilioConfigured,
  isWhatsAppConfigured,
  normalizePhone,
  sendMessage,
  whatsAppId,
  type Channel,
  type Content,
} from "./twilio";
import { fillTemplate, templateStatuses, type TemplateKey } from "./whatsapp";

export type AutomaticKind = "documents" | "rent" | "updates";
export type TextKind = AutomaticKind | "custom" | "test";
export type TextSettings = Record<AutomaticKind, boolean>;
export type TextResult = { ok: true } | { ok: false; error: string; uncertain?: boolean };

export interface TextMessage {
  id: string;
  to_name: string;
  to_phone: string;
  kind: TextKind;
  channel: Channel;
  body: string;
  status: string;
  error: string | null;
  twilio_sid: string | null;
  created_at: string;
}

export interface TextableTenant {
  id: string;
  name: string;
  phone: string | null;
  on: boolean;
  whatsapp: boolean;
  /** Where they replied STOP, so only they can turn messages back on. */
  stopped: Channel[];
}

/** A template and its blanks after the tenant's and landlord's names. */
export type Template = { key: TemplateKey; values: string[] };

const HOUR = 60 * 60 * 1000;
/** Twilio's and WhatsApp's words for opting out and back in. */
export const STOP_WORDS = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout)\s*[.!]?\s*$/i;
export const START_WORDS = /^\s*(start|unstop)\s*[.!]?\s*$/i;

/** A stop on runaway costs, well above what one landlord needs. */
const DAILY_LIMIT = 100;
const STILL_MOVING = ["accepted", "queued", "sending", "sent"];

/** Next caches fetches by default, and a stale opt-out must never be used. */
export const createDb = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  });
type Db = ReturnType<typeof createDb>;

export const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "https://tenantporch.com";

/**
 * One curly quote or long dash more than doubles what a text costs, so they
 * are swapped for plain ones.
 */
const plain = (text: string) =>
  text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u00a0/g, " ");

export const shorten = (text: string, max = 60) =>
  text.length > max ? `${text.slice(0, max - 3).trimEnd()}...` : text;

/** Whether the landlord's plan or add-ons include texting. */
export async function hasTexting(landlordId: string, db: Db = createDb()) {
  const { data } = await db
    .from("rp_landlord_profiles")
    .select("id, rp_plans(slug), rp_landlord_addons(status, rp_plan_addons(slug))")
    .eq("user_id", landlordId)
    .maybeSingle();
  if (!data) return false;
  const profile = data as unknown as {
    rp_plans: { slug: string } | null;
    rp_landlord_addons: { status: string; rp_plan_addons: { slug: string } | null }[];
  };
  const addons = profile.rp_landlord_addons
    .filter((addon) => addon.status === "active" && addon.rp_plan_addons)
    .map((addon) => addon.rp_plan_addons!.slug);
  return isFeatureAvailable("sms_notifications", profile.rp_plans?.slug ?? "free", addons);
}

export async function getSettings(landlordId: string, db: Db = createDb()): Promise<TextSettings> {
  const { data, error } = await db
    .from("rp_text_settings")
    .select("documents, rent, updates")
    .eq("landlord_id", landlordId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ?? { documents: true, rent: true, updates: true };
}

export async function saveSettings(landlordId: string, settings: TextSettings) {
  const { error } = await createDb()
    .from("rp_text_settings")
    .upsert({ landlord_id: landlordId, ...settings });
  if (error) throw new Error(error.message);
}

/** Whether this kind of text can go out for this landlord at all. */
export async function canText(landlordId: string, kind: AutomaticKind) {
  if (!isTwilioConfigured()) return false;
  const db = createDb();
  return (await hasTexting(landlordId, db)) && (await getSettings(landlordId, db))[kind];
}

/** Everyone on a current or upcoming lease with this landlord. */
export async function listTenants(landlordId: string, db: Db = createDb()): Promise<TextableTenant[]> {
  const { data, error } = await db
    .from("rp_lease_tenants")
    .select(
      "rp_users!inner(id, first_name, last_name, email, phone, notification_sms, notification_whatsapp, sms_stopped_at, whatsapp_stopped_at), rp_leases!inner(status, rp_properties!inner(landlord_id))"
    )
    .eq("rp_leases.rp_properties.landlord_id", landlordId)
    .in("rp_leases.status", ["active", "draft"]);
  if (error) throw new Error(error.message);
  const rows = data as unknown as {
    rp_users: {
      id: string;
      first_name: string;
      last_name: string;
      email: string;
      phone: string | null;
      notification_sms: boolean | null;
      notification_whatsapp: boolean;
      sms_stopped_at: string | null;
      whatsapp_stopped_at: string | null;
    };
  }[];
  const tenants = rows.map(({ rp_users: user }) => ({
    id: user.id,
    name: `${user.first_name} ${user.last_name}`.trim() || user.email,
    phone: user.phone,
    on: !!user.notification_sms,
    whatsapp: user.notification_whatsapp,
    stopped: [
      ...(user.sms_stopped_at ? (["sms"] as const) : []),
      ...(user.whatsapp_stopped_at ? (["whatsapp"] as const) : []),
    ],
  }));
  return Array.from(new Map(tenants.map((tenant) => [tenant.id, tenant])).values());
}

/**
 * What WhatsApp allows right now: anything within a day of their last message,
 * otherwise only an approved template.
 */
async function whatsAppContent(
  db: Db,
  /** Everything they may have written from: their number, and their WhatsApp ID. */
  addresses: string[],
  names: { to: string; sender: string },
  body: string,
  template: Template
): Promise<{ content: Content; saved: string } | { error: string }> {
  if (!isWhatsAppConfigured()) return { error: "WhatsApp isn't set up yet" };
  const { data: received, error } = await db
    .from("rp_text_replies")
    .select("body, created_at")
    .in("from_phone", addresses)
    .eq("channel", "whatsapp")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return { error: "The message could not be prepared" };
  const choice = received.find(({ body: text }) => STOP_WORDS.test(text) || START_WORDS.test(text));
  if (choice && STOP_WORDS.test(choice.body)) return { error: "They replied STOP, so they can't be messaged" };

  // A few minutes short of a day, so the window can't close on the way.
  if (received.length && Date.now() - Date.parse(received[0].created_at) < 23.9 * HOUR) {
    const text = `${names.sender} (TenantPorch): ${body}`;
    return { content: { body: text }, saved: text };
  }
  const statuses = await templateStatuses();
  if (!statuses) return { error: "WhatsApp's message templates could not be read" };
  const match = statuses.find(({ key }) => key === template.key)!;
  if (match.status !== "approved" || !match.sid) {
    return { error: "WhatsApp hasn't approved this kind of message yet" };
  }
  const filled = fillTemplate(template.key, [names.to, names.sender, ...template.values]);
  return { content: { templateSid: match.sid, variables: filled.variables }, saved: filled.body };
}

/**
 * Sends one message and records it. Callers check that the landlord may text
 * this person. secret is added to the text but not to the saved copy.
 */
export async function sendText(input: {
  landlordId: string;
  tenantId?: string;
  name: string;
  /** Or, on WhatsApp, the ID of someone whose number is hidden. */
  phone: string;
  kind: TextKind;
  body: string;
  secret?: string;
  dedupeKey?: string;
  channel?: Channel;
  /** For WhatsApp, when they haven't written in the last day. */
  template?: Template;
}): Promise<TextResult> {
  const channel = input.channel ?? "sms";
  const phone = (channel === "whatsapp" && whatsAppId(input.phone)) || normalizePhone(input.phone);
  if (!phone) return { ok: false, error: "That isn't a Canadian or US phone number" };
  if (!isTwilioConfigured()) return { ok: false, error: "Twilio isn't set up yet" };
  const db = createDb();

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [{ data: landlord }, { count, error: countError }] = await Promise.all([
    db.from("rp_users").select("first_name, last_name").eq("id", input.landlordId).single(),
    db
      .from("rp_text_messages")
      .select("id", { count: "exact", head: true })
      .eq("landlord_id", input.landlordId)
      .gte("created_at", since),
  ]);
  if (!landlord || countError) return { ok: false, error: "The text could not be prepared" };
  if ((count ?? 0) >= DAILY_LIMIT) {
    return { ok: false, error: `The limit of ${DAILY_LIMIT} texts a day was reached` };
  }

  const sender = `${landlord.first_name} ${landlord.last_name}`.trim();
  const compose = (secret: string) =>
    plain(`${sender} (TenantPorch): ${input.body}${secret}\nReply STOP to opt out.`);

  let content: Content = { body: compose(input.secret ? ` ${input.secret}` : "") };
  let savedBody = compose(input.secret ? " [private link]" : "");
  if (channel === "whatsapp") {
    const names = { to: input.tenantId ? input.name.split(" ")[0] : "there", sender };
    const template = input.template ?? { key: "update", values: [input.body] };
    const { data: tenant, error: tenantError } = input.tenantId
      ? await db.from("rp_users").select("phone, whatsapp_id").eq("id", input.tenantId).maybeSingle()
      : { data: null, error: null };
    if (tenantError) return { ok: false, error: "The message could not be prepared" };
    const addresses = [phone, normalizePhone(tenant?.phone ?? ""), tenant?.whatsapp_id].filter(Boolean) as string[];
    const allowed = await whatsAppContent(db, addresses, names, input.body, template);
    if ("error" in allowed) return { ok: false, error: allowed.error };
    ({ content, saved: savedBody } = allowed);
  }

  // Saved first, so a repeated key stops the second text before it is sent.
  const { data: saved, error } = await db
    .from("rp_text_messages")
    .insert({
      landlord_id: input.landlordId,
      tenant_id: input.tenantId ?? null,
      to_name: input.name,
      to_phone: phone,
      kind: input.kind,
      channel,
      body: savedBody,
      dedupe_key: input.dedupeKey ?? null,
    })
    .select("id")
    .single();
  if (error?.code === "23505") return { ok: false, error: "This was already sent", uncertain: true };
  if (error) return { ok: false, error: "The text could not be saved, so it wasn't sent" };

  const result = await sendMessage(phone, content, channel);
  const { error: updateError } = await db
    .from("rp_text_messages")
    .update(
      result.state === "accepted"
        ? { status: result.status, twilio_sid: result.sid }
        : {
            status: result.state === "refused" ? "failed" : "unknown",
            error: result.error,
            // A refused text never went out, so it may be tried again.
            ...(result.state === "refused" ? { dedupe_key: null } : {}),
          }
    )
    .eq("id", saved.id);
  if (updateError) console.error("Text status not saved", saved.id, updateError.message);

  if (result.state === "refused" && result.optedOut && input.tenantId) {
    await db.from("rp_users").update({ [switchFor(channel)]: false, [stopFor(channel)]: new Date().toISOString() }).eq("id", input.tenantId);
  }
  return result.state === "accepted" ? { ok: true }
    : { ok: false, error: result.error, uncertain: result.state === "unknown" };
}

export const switchFor = (channel: Channel) =>
  channel === "whatsapp" ? "notification_whatsapp" : "notification_sms";
export const stopFor = (channel: Channel) =>
  channel === "whatsapp" ? "whatsapp_stopped_at" : "sms_stopped_at";

/** Messages a tenant on WhatsApp if they use it here, and by text otherwise. */
export async function messageTenant(
  tenant: TextableTenant,
  input: { landlordId: string; kind: TextKind; body: string; dedupeKey?: string; template?: Template }
): Promise<TextResult> {
  if (!tenant.phone || !(tenant.on || tenant.whatsapp)) {
    return { ok: false, error: "Turn on texts or WhatsApp for this tenant first" };
  }
  const message = { ...input, tenantId: tenant.id, name: tenant.name, phone: tenant.phone };
  if (!tenant.whatsapp) return sendText(message);
  const result = await sendText({ ...message, channel: "whatsapp" });
  return result.ok || result.uncertain || !tenant.on ? result : sendText(message);
}

/**
 * Messages a tenant about something that just happened, if the landlord and the
 * tenant have messages on. Never throws, so it can't break what triggered it.
 */
export async function textTenant(input: {
  landlordId: string;
  tenantId: string;
  kind: AutomaticKind;
  body: string;
  dedupeKey?: string;
  template?: Template;
}): Promise<TextResult> {
  try {
    if (!(await canText(input.landlordId, input.kind))) return { ok: false, error: "Texts are off" };
    const tenant = (await listTenants(input.landlordId)).find(({ id }) => id === input.tenantId);
    if (!tenant) return { ok: false, error: "They aren't on a current lease" };
    return await messageTenant(tenant, input);
  } catch (error) {
    console.error("Tenant text failed", input.kind, error);
    return { ok: false, error: "The text could not be sent" };
  }
}

/** The landlord's latest texts, with delivery news from Twilio for recent ones. */
export async function listTexts(landlordId: string): Promise<TextMessage[]> {
  const db = createDb();
  const { data, error } = await db
    .from("rp_text_messages")
    .select("id, to_name, to_phone, kind, channel, body, status, error, twilio_sid, created_at")
    .eq("landlord_id", landlordId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  const messages = data as TextMessage[];
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const moving = messages
    .filter((m) => m.twilio_sid && STILL_MOVING.includes(m.status) && Date.parse(m.created_at) > dayAgo)
    .slice(0, 10);
  await Promise.all(
    moving.map(async (message) => {
      const latest = await fetchSmsStatus(message.twilio_sid!);
      if (!latest || latest.status === message.status) return;
      Object.assign(message, latest);
      await db.from("rp_text_messages").update(latest).eq("id", message.id);
    })
  );
  return messages;
}
