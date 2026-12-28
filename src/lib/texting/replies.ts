import { createNotification } from "@/lib/notifications";
import { sendTextReply } from "@/lib/pdf-signing/emails";
import { appUrl, createDb, shorten } from "./service";
import { fetchPicture, normalizePhone } from "./twilio";

type Db = ReturnType<typeof createDb>;

export interface TextReply {
  id: string;
  from_name: string | null;
  from_phone: string;
  body: string;
  pictures: number;
  email_error: string | null;
  created_at: string;
}

/** Twilio blocks further texts to a number that replies with one of these. */
const STOP_WORDS = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout)\s*$/i;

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

/** Saves a text from Twilio, then tells the landlord by email and in the app. */
export async function receiveReply(fields: Record<string, string>) {
  const db = createDb();
  // Short codes, such as those that send login codes, stay as they are.
  const phone = normalizePhone(fields.From ?? "") ?? fields.From ?? "";
  const body = (fields.Body ?? "").trim();
  const owner = await findLandlord(db, phone);
  if (!owner) {
    console.error("Text from an unknown number has no landlord", fields.MessageSid);
    return;
  }

  const pictures = Math.min(Number(fields.NumMedia) || 0, 10);
  const { data: saved, error } = await db
    .from("rp_text_replies")
    .insert({
      landlord_id: owner.landlordId,
      tenant_id: owner.tenantId,
      from_name: owner.name,
      from_phone: phone,
      body,
      pictures,
      twilio_sid: fields.MessageSid,
    })
    .select("id")
    .single();
  if (error?.code === "23505") return;
  if (error) throw new Error(error.message);

  const stopped = STOP_WORDS.test(body);
  if (stopped && owner.tenantId) {
    await db.from("rp_users").update({ notification_sms: false }).eq("id", owner.tenantId);
  }

  const from = owner.name ?? phone;
  await createNotification({
    userId: owner.landlordId,
    title: `Text from ${from}`,
    body: shorten(body || "A picture", 200),
    type: "general",
    actionUrl: "/admin/texts",
  });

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
        from,
        phone,
        body,
        stopped,
        missing: pictures - attachments.length,
        attachments,
        url: `${appUrl()}/admin/texts`,
      })
    : "The landlord's email address could not be read";
  if (emailError) {
    console.error("Text reply not emailed", saved.id, emailError);
    await db.from("rp_text_replies").update({ email_error: emailError }).eq("id", saved.id);
  }
}

export async function listReplies(landlordId: string): Promise<TextReply[]> {
  const { data, error } = await createDb()
    .from("rp_text_replies")
    .select("id, from_name, from_phone, body, pictures, email_error, created_at")
    .eq("landlord_id", landlordId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return data;
}
