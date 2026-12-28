import { createAdminClient } from "@/lib/supabase/admin";

/** The values rp_notifications_type_check allows. */
export type NotificationType =
  | "rent_due"
  | "rent_overdue"
  | "payment_received"
  | "maintenance_update"
  | "document_uploaded"
  | "notice"
  | "utility_bill"
  | "screening_complete"
  | "general";

/**
 * Create an in-app notification for a user.
 * This is a plain utility — NOT a server action.
 *
 * It writes with the service role because row-level security has no INSERT
 * policy on rp_notifications: people can only read and update their own. The
 * caller must therefore have checked that the sender may notify this user.
 *
 * Failures are logged, never thrown, so notifications can't break the main flow.
 */
export async function createNotification(params: {
  userId: string;
  title: string;
  body: string;
  type: NotificationType;
  actionUrl?: string;
}): Promise<void> {
  try {
    const { error } = await createAdminClient()
      .from("rp_notifications")
      .insert({
        user_id: params.userId,
        title: params.title,
        body: params.body,
        type: params.type,
        action_url: params.actionUrl ?? null,
      });
    if (error) {
      console.error("Notification not saved:", params.title, error.message);
    }
  } catch (err) {
    console.error("Notification not saved:", params.title, err);
  }
}
