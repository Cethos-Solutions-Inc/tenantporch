import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Creates a tenant's login and profile. Needs the service-role client.
 *
 * The on_auth_user_created trigger inserts the rp_users row together with the
 * login, so the profile is upserted: a plain insert always hits the unique
 * auth_id.
 */
export async function createTenantAccount(
  admin: SupabaseClient,
  tenant: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    mustChangePassword: boolean;
  }
): Promise<{ id: string; error?: never } | { id?: never; error: string }> {
  const { data: auth, error: authError } = await admin.auth.admin.createUser({
    email: tenant.email,
    password: tenant.password,
    email_confirm: true,
    user_metadata: {
      first_name: tenant.firstName,
      last_name: tenant.lastName,
      role: "tenant",
      ...(tenant.mustChangePassword ? { temp_password: true } : {}),
    },
  });
  if (authError) return { error: authError.message };

  const { data: profile, error: profileError } = await admin
    .from("rp_users")
    .upsert(
      {
        auth_id: auth.user.id,
        first_name: tenant.firstName,
        last_name: tenant.lastName,
        email: tenant.email,
        phone: tenant.phone,
        role: "tenant",
        must_change_password: tenant.mustChangePassword,
      },
      { onConflict: "auth_id" }
    )
    .select("id")
    .single();

  if (profileError) {
    // The profile references the login, so it has to go first.
    await admin.from("rp_users").delete().eq("auth_id", auth.user.id);
    await admin.auth.admin.deleteUser(auth.user.id);
    return { error: profileError.message };
  }
  return { id: profile.id };
}
