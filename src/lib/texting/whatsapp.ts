import { fetchTemplates } from "./twilio";

/**
 * WhatsApp only lets a business start a conversation with a message it has
 * approved. These are created in Twilio's Content Template Builder under the
 * same name and with the same words, then approved by WhatsApp. {{1}} is the
 * tenant's first name and {{2}} the landlord.
 */
export const TEMPLATES = {
  rent: {
    name: "tenantporch_rent_reminder",
    body: "Hi {{1}}, this is a rent reminder from {{2}}. Your rent of {{3}} for {{4}} is due {{5}}. If it's already paid or set to pay automatically, there's nothing to do. Reply STOP to opt out.",
  },
  maintenance: {
    name: "tenantporch_maintenance_update",
    body: "Hi {{1}}, this is an update from {{2}} on your maintenance request. \"{{3}}\" is now {{4}}. You can reply here with questions, or reply STOP to opt out.",
  },
  update: {
    name: "tenantporch_tenancy_update",
    body: "Hi {{1}}, this is an update from {{2}} about your tenancy:\n\n{{3}}\n\nYou can reply here with questions, or reply STOP to opt out.",
  },
} as const;

export type TemplateKey = keyof typeof TEMPLATES;

/** WhatsApp refuses line breaks and long gaps inside a template's blanks. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim() || "-";

export function fillTemplate(key: TemplateKey, values: string[]) {
  const variables = Object.fromEntries(values.map((value, i) => [String(i + 1), oneLine(value)]));
  return {
    variables,
    body: TEMPLATES[key].body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => variables[n] ?? ""),
  };
}

export interface TemplateStatus {
  key: TemplateKey;
  name: string;
  sid: string | null;
  /** WhatsApp's own word, such as "approved" or "pending". */
  status: string;
  reason: string | null;
}

let approved: { until: number; list: TemplateStatus[] } | null = null;

/** What WhatsApp says about each template, or null when Twilio can't be read. */
export async function templateStatuses(): Promise<TemplateStatus[] | null> {
  if (approved && approved.until > Date.now()) return approved.list;
  const found = await fetchTemplates();
  if (!found) return null;
  const list = (Object.keys(TEMPLATES) as TemplateKey[]).map((key) => {
    const { name } = TEMPLATES[key];
    const matches = found.filter((template) => template.name === name);
    const match = matches.find((template) => template.status === "approved") ?? matches[0];
    return {
      key,
      name,
      sid: match?.sid ?? null,
      status: match?.status ?? "missing",
      reason: match?.reason ?? null,
    };
  });
  // Kept only once all are approved, so a new approval is noticed right away.
  approved = list.every(({ status }) => status === "approved")
    ? { until: Date.now() + 10 * 60 * 1000, list }
    : null;
  return list;
}
