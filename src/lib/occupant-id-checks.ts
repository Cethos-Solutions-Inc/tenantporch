import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { createNotification } from "@/lib/notifications";

export type OccupantIdStatus = "none" | "processing" | "verified" | "failed";

/** "Jatinder Singh Gill" becomes "jatinder-singh-gill", as used in the ID check links. */
export function idCheckReference(fullName: string): string {
  return fullName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * One person can open their link several times, and each opening makes a new
 * session. A verified one always wins; otherwise the newest attempt counts.
 */
export function pickIdCheck(
  sessions: Stripe.Identity.VerificationSession[]
): { status: OccupantIdStatus; session: Stripe.Identity.VerificationSession | null } {
  const newestFirst = [...sessions].sort((a, b) => b.created - a.created);

  const verified = newestFirst.find((s) => s.status === "verified");
  if (verified) return { status: "verified", session: verified };

  for (const session of newestFirst) {
    if (session.status === "processing") return { status: "processing", session };
    // Without an error the link was opened but nothing was submitted.
    if (session.status === "requires_input" && session.last_error) {
      return { status: "failed", session };
    }
  }
  return { status: "none", session: null };
}

async function nameOnId(sessionId: string): Promise<string | null> {
  try {
    const { verified_outputs: outputs } =
      await stripe.identity.verificationSessions.retrieve(sessionId, {
        expand: ["verified_outputs"],
      });
    return [outputs?.first_name, outputs?.last_name].filter(Boolean).join(" ") || null;
  } catch (err) {
    // The result still counts; the page asks the landlord to check the name in Stripe.
    console.error("Could not read the name on the ID:", err);
    return null;
  }
}

/**
 * Copy the Stripe result for this reference onto the occupant who has it.
 * Reads from Stripe rather than trusting the event, so repeated or out-of-order
 * events are safe, and checks finished before the occupant was added are found.
 * Throws if Stripe or the database fails, so Stripe retries the webhook.
 */
export async function syncOccupantIdCheck(reference: string): Promise<void> {
  const supabase = createAdminClient();

  const { data: occupant, error } = await supabase
    .from("rp_lease_occupants")
    .select("id, full_name, id_check_status, rp_leases!inner(rp_properties!inner(landlord_id))")
    .eq("id_check_reference", reference)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!occupant || occupant.id_check_status === "verified") return;

  const { data: sessions } = await stripe.identity.verificationSessions.list({
    client_reference_id: reference,
    limit: 100,
  });
  const { status, session } = pickIdCheck(sessions);
  if (status === occupant.id_check_status) return;

  const verified = status === "verified" && session;
  // The status filter stops two events handled at once from notifying twice.
  const { data: updated, error: updateError } = await supabase
    .from("rp_lease_occupants")
    .update({
      id_check_status: status,
      stripe_session_id: session?.id ?? null,
      name_on_id: verified ? await nameOnId(session.id) : null,
      id_verified_at: verified ? await verifiedAt(session) : null,
    })
    .eq("id", occupant.id)
    .eq("id_check_status", occupant.id_check_status)
    .select("id");
  if (updateError) throw new Error(updateError.message);
  if (!updated?.length) return;

  if (status === "verified" || status === "failed") {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const landlordId = (occupant.rp_leases as any).rp_properties.landlord_id;
    await createNotification({
      userId: landlordId,
      title: status === "verified" ? "Occupant ID verified" : "Occupant ID check failed",
      body:
        status === "verified"
          ? `${occupant.full_name} finished the Stripe ID check.`
          : `${occupant.full_name}'s Stripe ID check didn't pass. The same link can be used to try again.`,
      type: "general",
      actionUrl: "/admin/tenants",
    });
  }
}

/** Sessions don't say when they were verified; their report does. */
async function verifiedAt(session: Stripe.Identity.VerificationSession): Promise<string> {
  const report = session.last_verification_report;
  try {
    if (report) {
      const { created } =
        typeof report === "string"
          ? await stripe.identity.verificationReports.retrieve(report)
          : report;
      return new Date(created * 1000).toISOString();
    }
  } catch (err) {
    console.error("Could not read the ID check report:", err);
  }
  return new Date(session.created * 1000).toISOString();
}
