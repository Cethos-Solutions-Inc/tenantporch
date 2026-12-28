"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentLandlord } from "@/lib/pdf-signing/service";
import { linkWhatsApp } from "@/lib/texting/replies";
import {
  createDb,
  hasTexting,
  listTenants,
  messageTenant,
  saveSettings,
  sendText,
  switchFor,
  type TextResult,
  type TextSettings,
} from "@/lib/texting/service";
import { normalizePhone, whatsAppId, type Channel } from "@/lib/texting/twilio";

const BAD_PHONE = "Enter a Canadian or US mobile number, like 403-555-0123";
const fail = (error: string): TextResult => ({ ok: false, error });

/** Runs an action for a landlord who has texting, and refreshes the page. */
async function asLandlord(run: (landlordId: string) => Promise<TextResult>): Promise<TextResult> {
  try {
    const landlord = await currentLandlord();
    if (!landlord) return fail("Please sign in as a landlord");
    if (!(await hasTexting(landlord.id))) return fail("Texting isn't part of your plan");
    const result = await run(landlord.id);
    revalidatePath("/admin/texts");
    return result;
  } catch (error) {
    console.error("Text action failed", error);
    return fail("Something went wrong. Please try again.");
  }
}

const settingsSchema = z.object({ documents: z.boolean(), rent: z.boolean(), updates: z.boolean() });

export async function saveTextSettings(settings: TextSettings) {
  return asLandlord(async (landlordId) => {
    await saveSettings(landlordId, settingsSchema.parse(settings));
    return { ok: true };
  });
}

export async function setTenantTexts(tenantId: string, phone: string, channel: Channel, on: boolean) {
  return asLandlord(async (landlordId) => {
    const tenant = (await listTenants(landlordId)).find(({ id }) => id === tenantId);
    if (!tenant) return fail("That tenant isn't on one of your leases");
    if (on && tenant.stopped.includes(channel)) return fail("They replied STOP. Only they can turn messages back on, by sending START.");
    const number = normalizePhone(phone);
    if (on && !number) return fail(BAD_PHONE);
    const { error } = await createDb()
      .from("rp_users")
      .update({
        [switchFor(channel)]: on,
        ...(number ? { phone: number } : {}),
      })
      .eq("id", tenantId);
    return error ? fail("The change could not be saved") : { ok: true };
  });
}

export async function sendTestText(phone: string, channel: Channel) {
  return asLandlord((landlordId) =>
    sendText({
      landlordId,
      name: "You (test)",
      phone,
      kind: "test",
      channel: channel === "whatsapp" ? "whatsapp" : "sms",
      body: "This is a test. Messages from your portal are working.",
    })
  );
}

const customSchema = z.object({
  body: z.string().trim().min(1).max(480),
  to: z.union([
    z.object({ tenantId: z.string() }),
    z.object({ name: z.string().trim().min(1).max(120), phone: z.string(), agreed: z.literal(true) }),
  ]),
});

export async function sendCustomText(input: z.input<typeof customSchema>) {
  return asLandlord(async (landlordId) => {
    const parsed = customSchema.safeParse(input);
    if (!parsed.success) return fail("Choose who to text and write a message");
    const { body, to } = parsed.data;
    if (!("tenantId" in to)) {
      if (!normalizePhone(to.phone)) return fail(BAD_PHONE);
      return sendText({ landlordId, name: to.name, phone: to.phone, kind: "custom", body });
    }
    const tenant = (await listTenants(landlordId)).find(({ id }) => id === to.tenantId);
    if (!tenant) return fail("That tenant isn't on one of your leases");
    return messageTenant(tenant, { landlordId, kind: "custom", body });
  });
}

/** Says which tenant a hidden WhatsApp number belongs to, or none. */
export async function identifyWhatsApp(replyId: string, tenantId: string | null) {
  return asLandlord(async (landlordId) => {
    const { data: reply } = await createDb()
      .from("rp_text_replies")
      .select("from_phone")
      .eq("id", z.string().uuid().parse(replyId))
      .eq("landlord_id", landlordId)
      .maybeSingle();
    const id = whatsAppId(reply?.from_phone);
    if (!id) return fail("That message could not be found");
    const tenant = tenantId ? (await listTenants(landlordId)).find((item) => item.id === tenantId) : null;
    if (tenant === undefined) return fail("That tenant isn't on one of your leases");
    await linkWhatsApp(landlordId, id, tenant);
    return { ok: true };
  });
}

const replySchema = z.object({ replyId: z.string().uuid(), body: z.string().trim().min(1).max(480) });

/** Answers someone who texted the landlord. */
export async function answerText(replyId: string, body: string) {
  return asLandlord(async (landlordId) => {
    const parsed = replySchema.safeParse({ replyId, body });
    if (!parsed.success) return fail("Write a message first");
    const { data: reply } = await createDb()
      .from("rp_text_replies")
      .select("tenant_id, from_name, from_phone, channel")
      .eq("id", parsed.data.replyId)
      .eq("landlord_id", landlordId)
      .maybeSingle();
    if (!reply) return fail("That text could not be found");
    return sendText({
      landlordId,
      tenantId: reply.tenant_id ?? undefined,
      name: reply.from_name ?? (whatsAppId(reply.from_phone) ? "Someone on WhatsApp" : reply.from_phone),
      phone: reply.from_phone,
      kind: "custom",
      channel: reply.channel,
      body: parsed.data.body,
    });
  });
}
