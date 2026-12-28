import { createNotification } from "@/lib/notifications";
import { sendTextReply } from "@/lib/pdf-signing/emails";
import { handleRenterMessage, REPAIR, type Outcome, type Renter } from "./repairs";
import { appUrl, createDb, shorten, START_WORDS, STOP_WORDS, stopFor, switchFor } from "./service";
import { fetchPicture, normalizePhone, whatsAppId, type Channel } from "./twilio";

type Db = ReturnType<typeof createDb>;

export interface TextReply {
  id: string;
  tenant_id: string | null;
  from_name: string | null;
  /** Or their WhatsApp ID, when WhatsApp hides the number. */
  from_phone: string;
  /** The name they chose on WhatsApp, which could be anything. */
  profile_name: string | null;
  channel: Channel;
  body: string;
  pictures: number;
  email_error: string | null;
  created_at: string;
}

/** Everyone on a current or upcoming lease who has this number or WhatsApp ID. */
async function findRenters(db: Db, address: string): Promise<(Renter & { whatsappId: string | null })[]> {
  const id = whatsAppId(address);
  if (!id && !normalizePhone(address)) return [];
  const query = db
    .from("rp_lease_tenants")
    .select(
      "rp_users!inner(id, first_name, last_name, email, phone, whatsapp_id), rp_leases!inner(status, rp_properties!inner(id, address_line1, landlord_id, rp_users!inner(first_name, last_name)))"
    )
    .in("rp_leases.status", ["active", "draft"]);
  const { data, error } = await (id
    ? query.eq("rp_users.whatsapp_id", id)
    : // Numbers are saved however they were typed, but always end the same way.
      query.like("rp_users.phone", `%${address.slice(-4)}`));
  if (error) throw new Error(error.message);
  const rows = data as unknown as {
    rp_users: { id: string; first_name: string; last_name: string; email: string; phone: string | null; whatsapp_id: string | null };
    rp_leases: {
      status: string;
      rp_properties: {
        id: string;
        address_line1: string;
        landlord_id: string;
        rp_users: { first_name: string; last_name: string };
      };
    };
  }[];
  return rows
    .filter(({ rp_users: user }) => id || normalizePhone(user.phone ?? "") === address)
    .sort((a, b) => a.rp_leases.status.localeCompare(b.rp_leases.status))
    .map(({ rp_users: user, rp_leases: { rp_properties: home } }) => ({
      id: user.id,
      name: `${user.first_name} ${user.last_name}`.trim() || user.email,
      landlordId: home.landlord_id,
      landlordName: `${home.rp_users.first_name} ${home.rp_users.last_name}`.trim() || "your landlord",
      propertyId: home.id,
      address: home.address_line1,
      whatsappId: user.whatsapp_id,
    }));
}

/** Links a WhatsApp ID to one tenant, or to nobody. */
async function saveWhatsAppId(db: Db, id: string, tenantId: string | null) {
  const { error } = await db.from("rp_users").update({ whatsapp_id: null }).eq("whatsapp_id", id);
  if (error) throw new Error(error.message);
  if (!tenantId) return;
  const { error: saveError } = await db.from("rp_users").update({ whatsapp_id: id }).eq("id", tenantId);
  if (saveError) throw new Error(saveError.message);
}

/**
 * Records which tenant a hidden number belongs to, as told by the landlord, who
 * has already been checked to own both. Null means it isn't a tenant.
 */
export async function linkWhatsApp(landlordId: string, id: string, tenant: { id: string; name: string } | null) {
  const db = createDb();
  await saveWhatsAppId(db, id, tenant?.id ?? null);
  const { data, error } = await db
    .from("rp_text_replies")
    .update({ tenant_id: tenant?.id ?? null, from_name: tenant?.name ?? null })
    .eq("landlord_id", landlordId)
    .eq("from_phone", id)
    .select("body, created_at");
  if (error) throw new Error(error.message);
  // A STOP sent before anyone knew whose it was still counts.
  const choice = data
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .find(({ body }) => STOP_WORDS.test(body) || START_WORDS.test(body));
  if (tenant && choice && STOP_WORDS.test(choice.body)) await handleKeyword(db, tenant.id, choice.body, "whatsapp");
}

/** Who a text is for: the landlord who last texted that number. */
async function findLandlord(db: Db, phone: string) {
  const { data: last, error } = await db
    .from("rp_text_messages")
    .select("landlord_id, tenant_id, to_name")
    .eq("to_phone", phone)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  if (last.length) return { landlordId: last[0].landlord_id, tenantId: last[0].tenant_id, name: last[0].to_name };

  // A stranger's text has a clear owner only while one landlord uses texting.
  const { data: anyone, error: anyoneError } = await db
    .from("rp_text_messages")
    .select("landlord_id")
    .order("created_at", { ascending: false })
    .limit(1);
  if (anyoneError) throw new Error(anyoneError.message);
  if (!anyone.length) return null;
  const landlordId = anyone[0].landlord_id;
  const { data: others, error: othersError } = await db
    .from("rp_text_messages")
    .select("landlord_id")
    .neq("landlord_id", landlordId)
    .limit(1);
  if (othersError) throw new Error(othersError.message);
  return others.length ? null : { landlordId, tenantId: null, name: null };
}

/** Turns messages off or back on when that is all they wrote. */
async function handleKeyword(db: Db, tenantId: string | null, body: string, channel: Channel) {
  const stop = STOP_WORDS.test(body);
  if (!stop && !START_WORDS.test(body)) return null;
  if (tenantId) {
    const { error } = await db
      .from("rp_users")
      .update(
        stop
          ? // Both go quiet, but only this channel needs their START to come back.
            {
              notification_sms: false,
              notification_whatsapp: false,
              [stopFor(channel)]: new Date().toISOString(),
            }
          : { [switchFor(channel)]: true, [stopFor(channel)]: null }
      )
      .eq("id", tenantId);
    if (error) throw new Error(error.message);
  }
  return {
    answer: stop
      ? "You won't get any more messages from the portal. Reply START to turn them back on."
      : "Messages from the portal are on. Reply STOP at any time to turn them off.",
  };
}

/**
 * Saves a message from Twilio, then tells the landlord by email and in the app.
 * Returns what to answer on WhatsApp, if anything.
 */
export async function receiveReply(fields: Record<string, string>): Promise<string | null> {
  const db = createDb();
  const channel: Channel = fields.From?.startsWith("whatsapp:") ? "whatsapp" : "sms";
  // Short codes, such as those that send login codes, stay as they are.
  const address = (fields.From ?? "").replace(/^whatsapp:/, "");
  const hiddenId = channel === "whatsapp" ? whatsAppId(address) : null;
  const phone = hiddenId ?? normalizePhone(address) ?? address;
  // Sent with every WhatsApp message, even when the number is there too.
  const whatsappId = channel === "whatsapp" ? (whatsAppId(fields.ExternalUserId) ?? hiddenId) : null;
  const body = (fields.Body ?? "").trim();
  const [byAddress, last] = await Promise.all([findRenters(db, phone), findLandlord(db, phone)]);
  const renters = byAddress.length || !whatsappId ? byAddress : await findRenters(db, whatsappId);
  // With two landlords, or two people on one number, the last one messaged wins.
  const renter =
    renters.find(({ id }) => id === last?.tenantId) ??
    renters.find(({ landlordId }) => landlordId === last?.landlordId) ??
    renters[0];
  // Only the landlord can say whose a hidden number is.
  const sender = last && hiddenId ? { ...last, tenantId: null, name: null } : last;
  const owner = renter ? { landlordId: renter.landlordId, tenantId: renter.id, name: renter.name } : sender;
  if (!owner) {
    console.error("Text from an unknown number has no landlord", fields.MessageSid);
    return null;
  }

  const pictures = Math.min(Number(fields.NumMedia) || 0, 10);
  const { data: saved, error } = await db
    .from("rp_text_replies")
    .insert({
      landlord_id: owner.landlordId,
      tenant_id: owner.tenantId,
      from_name: owner.name,
      from_phone: phone,
      profile_name: (channel === "whatsapp" && fields.ProfileName?.trim().slice(0, 100)) || null,
      channel,
      body,
      pictures,
      twilio_sid: fields.MessageSid,
    })
    .select("id")
    .single();
  if (error?.code === "23505") return null;
  if (error) throw new Error(error.message);

  // Kept while the number shows, so they are still known if WhatsApp hides it later.
  if (renter && whatsappId && renter.whatsappId !== whatsappId) {
    await saveWhatsAppId(db, whatsappId, renter.id).catch((problem) =>
      console.error("WhatsApp ID not saved", saved.id, problem)
    );
  }

  const stopped = STOP_WORDS.test(body);
  const unknown = hiddenId !== null && !owner.tenantId;
  const from = owner.name ?? (hiddenId ? "a hidden number" : phone);
  const outcome = await respond();
  const title = outcome.notice?.title ?? `${channel === "whatsapp" ? "WhatsApp" : "Text"} from ${from}`;
  const url = outcome.notice?.url ?? `${appUrl()}/admin/texts`;

  /** From here on the message is saved, so a problem must not lose it. */
  async function respond(): Promise<Outcome> {
    try {
      if (unknown && stopped) {
        return {
          answer:
            "I've passed this on. WhatsApp hides your mobile number from us, so messages stop once your landlord confirms who you are. To stop texts right away, send STOP as a text.",
        };
      }
      const keyword = await handleKeyword(db, owner!.tenantId, body, channel);
      if (keyword) return keyword;
      // Texts can be sent under someone else's number, so only WhatsApp logs requests.
      if (channel === "sms") return {};
      if (renter) return await handleRenterMessage(db, renter, { body, pictures });
      if (!REPAIR.test(body)) return {};
      return {
        answer: unknown
          ? "Thanks, I've passed this on. WhatsApp hides your mobile number from us, so I can't log a maintenance request until your landlord confirms who you are."
          : "Thanks, I've passed this on. Maintenance requests can only be logged from the mobile number on a current lease.",
      };
    } catch (problem) {
      console.error("Message not handled", saved!.id, problem);
      return { answer: "Your message was passed on, but nothing else could be done with it. Please try again later." };
    }
  }

  await createNotification({
    userId: owner.landlordId,
    title,
    body: shorten(body || "A picture", 200),
    type: outcome.notice ? "maintenance_update" : "general",
    actionUrl: outcome.notice ? new URL(url).pathname : "/admin/texts",
  });
  if (outcome.quiet) return outcome.answer ?? null;

  const files = await Promise.all(
    Array.from({ length: pictures }, (_, i) =>
      fetchPicture(fields[`MediaUrl${i}`], fields[`MediaContentType${i}`], `picture-${i + 1}`)
    )
  );
  const attachments = files.filter((file) => file !== null);
  const { data: landlord } = await db.from("rp_users").select("email").eq("id", owner.landlordId).single();
  const emailError = landlord
    ? await sendTextReply({
        to: landlord.email,
        title,
        channel,
        phone: hiddenId ? null : phone,
        unknown,
        body,
        stopped,
        missing: pictures - attachments.length,
        attachments,
        button: { label: outcome.notice ? "Open the request" : "Reply in the portal", url },
      })
    : "The landlord's email address could not be read";
  if (emailError) {
    console.error("Text reply not emailed", saved.id, emailError);
    await db.from("rp_text_replies").update({ email_error: emailError }).eq("id", saved.id);
  }
  return channel === "whatsapp" ? (outcome.answer ?? null) : null;
}

export async function listReplies(landlordId: string): Promise<TextReply[]> {
  const { data, error } = await createDb()
    .from("rp_text_replies")
    .select("id, tenant_id, from_name, from_phone, profile_name, channel, body, pictures, email_error, created_at")
    .eq("landlord_id", landlordId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return data;
}
