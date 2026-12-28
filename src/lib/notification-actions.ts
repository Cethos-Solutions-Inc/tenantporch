"use server";

import { createClient } from "@/lib/supabase/server";

/** Row-level security limits this to the signed-in user's own notifications. */
export async function markNotificationsRead(ids: string[]) {
  if (ids.length === 0) return;
  const supabase = await createClient();
  const { error } = await supabase
    .from("rp_notifications")
    .update({ is_read: true })
    .in("id", ids);
  if (error) console.error("Notifications not marked read:", error.message);
}
