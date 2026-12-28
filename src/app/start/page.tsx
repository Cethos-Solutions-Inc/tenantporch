import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Where the installed app opens. */
export default async function StartPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?redirectTo=/start");
  const { data: rpUser } = await supabase.from("rp_users").select("role").eq("auth_id", user.id).single();
  redirect(rpUser?.role === "landlord" ? "/admin/home" : "/tenant/dashboard");
}
