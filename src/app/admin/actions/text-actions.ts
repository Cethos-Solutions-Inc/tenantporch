"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentLandlord } from "@/lib/pdf-signing/service";
import {
  createDb,
  hasTexting,
  listTenants,
  saveSettings,
  sendText,
  type TextResult,
  type TextSettings,
} from "@/lib/texting/service";
import { normalizePhone } from "@/lib/texting/twilio";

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

export async function setTenantTexts(tenantId: string, phone: string, on: boolean) {
  return asLandlord(async (landlordId) => {
    if (!(await listTenants(landlordId)).some(({ id }) => id === tenantId)) {
      return fail("That tenant isn't on one of your leases");
    }
    const number = normalizePhone(phone);
    if (on && !number) return fail(BAD_PHONE);
    const { error } = await createDb()
      .from("rp_users")
      .update({ notification_sms: on, ...(number ? { phone: number } : {}) })
      .eq("id", tenantId);
    return error ? fail("The change could not be saved") : { ok: true };
  });
}

export async function sendTestText(phone: string) {
  return asLandlord((landlordId) =>
    sendText({
      landlordId,
      name: "You (test)",
      phone,
      kind: "test",
      body: "This is a test. Texts from your portal are working.",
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
    if (!tenant?.on || !tenant.phone) return fail("Turn on texts for this tenant first");
    return sendText({ landlordId, tenantId: tenant.id, name: tenant.name, phone: tenant.phone, kind: "custom", body });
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
      .select("tenant_id, from_name, from_phone")
      .eq("id", parsed.data.replyId)
      .eq("landlord_id", landlordId)
      .maybeSingle();
    if (!reply) return fail("That text could not be found");
    return sendText({
      landlordId,
      tenantId: reply.tenant_id ?? undefined,
      name: reply.from_name ?? reply.from_phone,
      phone: reply.from_phone,
      kind: "custom",
      body: parsed.data.body,
    });
  });
}
