import { appUrl, shorten, type createDb } from "./service";

type Db = ReturnType<typeof createDb>;

/** A tenant on a current lease, found by the number they wrote from. */
export interface Renter {
  id: string;
  name: string;
  landlordId: string;
  landlordName: string;
  propertyId: string;
  address: string;
}

export interface Outcome {
  /** What to answer on WhatsApp, if anything. */
  answer?: string;
  /** Set when this should reach the landlord as more than a plain message. */
  notice?: { title: string; url: string };
  /** Nothing new for the landlord to read. */
  quiet?: boolean;
}

interface Chat {
  step: "offer" | "describe" | "urgency";
  draft: string;
  request_id: string | null;
  updated_at: string;
}

export const REPAIR = /^\s*(?:repair|maintenance)\b[\s:.,!-]*/i;
const URGENCY: Record<string, { level: string; label: string }> = {
  "1": { level: "emergency", label: "an emergency" },
  "2": { level: "high", label: "needed soon" },
  "3": { level: "low", label: "not urgent" },
};
/** WhatsApp's own window, after which an old question no longer makes sense. */
const CHAT_HOURS = 24;

const requestUrl = (id: string) => `${appUrl()}/admin/maintenance/${id}`;

async function saveChat(db: Db, tenantId: string, chat: Pick<Chat, "step"> & Partial<Chat>) {
  const { error } = await db.from("rp_repair_chats").upsert({
    tenant_id: tenantId,
    draft: "",
    request_id: null,
    ...chat,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}

async function logRequest(db: Db, renter: Renter, text: string, pictures: number): Promise<Outcome> {
  const title = shorten(text.split(/\n|(?<=[.!?])\s/)[0].trim() || "Reported on WhatsApp", 80);
  const { data, error } = await db
    .from("rp_maintenance_requests")
    .insert({
      property_id: renter.propertyId,
      tenant_id: renter.id,
      title,
      category: "general",
      urgency: "medium",
      description: `${text || "Sent as a picture."}\n\nSent by WhatsApp.${
        pictures ? " The pictures were emailed to the landlord." : ""
      }`,
      status: "submitted",
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  await saveChat(db, renter.id, { step: "urgency", request_id: data.id });
  return {
    answer: [
      `I've logged "${title}" for ${renter.address} and told ${renter.landlordName}.`,
      "How urgent is it? Reply with a number:\n1 - Emergency\n2 - Needed soon\n3 - Not urgent",
      "You can also send more details or pictures. If anyone is in danger, or you smell gas, leave and call 911 first.",
    ].join("\n\n"),
    notice: { title: `Maintenance request from ${renter.name}`, url: requestUrl(data.id) },
  };
}

/** Works out what a current tenant's WhatsApp message means and acts on it. */
export async function handleRenterMessage(
  db: Db,
  renter: Renter,
  message: { body: string; pictures: number }
): Promise<Outcome> {
  const { body, pictures } = message;
  const { data, error } = await db
    .from("rp_repair_chats")
    .select("step, draft, request_id, updated_at")
    .eq("tenant_id", renter.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const recent = data && Date.now() - Date.parse(data.updated_at) < CHAT_HOURS * 60 * 60 * 1000;
  const chat = recent ? (data as Chat) : null;

  if (REPAIR.test(body)) {
    const text = body.replace(REPAIR, "").trim() || (chat?.step === "offer" ? chat.draft : "");
    if (text || pictures) return logRequest(db, renter, text, pictures);
    await saveChat(db, renter.id, { step: "describe" });
    return {
      answer: "What needs fixing? Describe it in one message, and add a picture if you have one.",
      quiet: true,
    };
  }
  if (chat?.step === "describe") return logRequest(db, renter, body, pictures);

  if (chat?.step === "urgency" && chat.request_id) {
    const url = requestUrl(chat.request_id);
    const choice = pictures ? undefined : URGENCY[body.replace(/[\s.)]/g, "")];
    if (choice) {
      const { error: saveError } = await db
        .from("rp_maintenance_requests")
        .update({ urgency: choice.level })
        .eq("id", chat.request_id);
      if (saveError) throw new Error(saveError.message);
      return {
        answer: `Thanks, it's marked as ${choice.label}. ${renter.landlordName} can see it now.`,
        notice: { title: `${renter.name} says the maintenance request is ${choice.label}`, url },
        quiet: choice.level !== "emergency",
      };
    }
    const { data: request, error: readError } = await db
      .from("rp_maintenance_requests")
      .select("description")
      .eq("id", chat.request_id)
      .single();
    if (readError) throw new Error(readError.message);
    // The same heading the portal uses when a tenant adds to a request.
    const update = `--- Tenant Update (${new Date().toISOString()}) ---\n${body || "Sent a picture, emailed to the landlord."}`;
    const { error: saveError } = await db
      .from("rp_maintenance_requests")
      .update({ description: `${request.description}\n\n${update}` })
      .eq("id", chat.request_id);
    if (saveError) throw new Error(saveError.message);
    await saveChat(db, renter.id, { step: "urgency", request_id: chat.request_id });
    return {
      answer: "I've added that to your maintenance request. To report something else, start your message with REPAIR.",
      notice: { title: `More on a maintenance request from ${renter.name}`, url },
    };
  }

  // An ordinary message. The offer is made once per conversation, not every time.
  await saveChat(db, renter.id, { step: "offer", draft: body });
  return chat
    ? {}
    : {
        answer: `Thanks, I've passed this to ${renter.landlordName}. If it's something that needs fixing, reply REPAIR and I'll log it as a maintenance request.`,
      };
}
