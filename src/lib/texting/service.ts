import { createClient } from "@supabase/supabase-js";
import { isFeatureAvailable } from "@/lib/feature-gates";
import { fetchSmsStatus, isTwilioConfigured, normalizePhone, sendSms } from "./twilio";

export type AutomaticKind = "documents" | "rent" | "updates";
export type TextKind = AutomaticKind | "custom" | "test";
export type TextSettings = Record<AutomaticKind, boolean>;
export type TextResult = { ok: true } | { ok: false; error: string };

export interface TextMessage {
  id: string;
  to_name: string;
  to_phone: string;
  kind: TextKind;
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
}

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
      "rp_users!inner(id, first_name, last_name, email, phone, notification_sms), rp_leases!inner(status, rp_properties!inner(landlord_id))"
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
    };
  }[];
  const tenants = rows.map(({ rp_users: user }) => ({
    id: user.id,
    name: `${user.first_name} ${user.last_name}`.trim() || user.email,
    phone: user.phone,
    on: !!user.notification_sms,
  }));
  return Array.from(new Map(tenants.map((tenant) => [tenant.id, tenant])).values());
}

/**
 * Sends one text and records it. Callers check that the landlord may text
 * this person. secret is added to the text but not to the saved copy.
 */
export async function sendText(input: {
  landlordId: string;
  tenantId?: string;
  name: string;
  phone: string;
  kind: TextKind;
  body: string;
  secret?: string;
  dedupeKey?: string;
}): Promise<TextResult> {
  const phone = normalizePhone(input.phone);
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

  // Saved first, so a repeated key stops the second text before it is sent.
  const { data: saved, error } = await db
    .from("rp_text_messages")
    .insert({
      landlord_id: input.landlordId,
      tenant_id: input.tenantId ?? null,
      to_name: input.name,
      to_phone: phone,
      kind: input.kind,
      body: compose(input.secret ? " [private link]" : ""),
      dedupe_key: input.dedupeKey ?? null,
    })
    .select("id")
    .single();
  if (error?.code === "23505") return { ok: false, error: "This text was already sent" };
  if (error) return { ok: false, error: "The text could not be saved, so it wasn't sent" };

  const result = await sendSms(phone, compose(input.secret ? ` ${input.secret}` : ""));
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
    await db.from("rp_users").update({ notification_sms: false }).eq("id", input.tenantId);
  }
  return result.state === "accepted" ? { ok: true } : { ok: false, error: result.error };
}

/**
 * Texts a tenant about something that just happened, if the landlord and the
 * tenant have texts on. Never throws, so it can't break what triggered it.
 */
export async function textTenant(input: {
  landlordId: string;
  tenantId: string;
  kind: AutomaticKind;
  body: string;
  dedupeKey?: string;
}): Promise<TextResult> {
  try {
    if (!(await canText(input.landlordId, input.kind))) return { ok: false, error: "Texts are off" };
    const tenant = (await listTenants(input.landlordId)).find(({ id }) => id === input.tenantId);
    if (!tenant?.on || !tenant.phone) return { ok: false, error: "Texts are off for this tenant" };
    return await sendText({ ...input, name: tenant.name, phone: tenant.phone });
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
    .select("id, to_name, to_phone, kind, body, status, error, twilio_sid, created_at")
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
