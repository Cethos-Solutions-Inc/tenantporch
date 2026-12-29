"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { idCheckReference, syncOccupantIdCheck } from "@/lib/occupant-id-checks";

type Result = { success: boolean; error?: string };

/** The lease must be on one of the signed-in landlord's properties. */
async function ownsLease(leaseId: string): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;

  const { data: rpUser } = await supabase
    .from("rp_users")
    .select("id, role")
    .eq("auth_id", user.id)
    .single();
  if (rpUser?.role !== "landlord") return false;

  const { data: lease } = await supabase
    .from("rp_leases")
    .select("id, rp_properties!inner(landlord_id)")
    .eq("id", leaseId)
    .eq("rp_properties.landlord_id", rpUser.id)
    .maybeSingle();
  return !!lease;
}

export async function addOccupant(leaseId: string, name: string): Promise<Result> {
  try {
    const fullName = name.trim().replace(/\s+/g, " ");
    const base = idCheckReference(fullName);
    if (!base) return { success: false, error: "Enter the person's full name" };
    if (!(await ownsLease(leaseId))) return { success: false, error: "Lease not found" };

    const admin = createAdminClient();
    // References are unique across all leases, so a repeated name gets a suffix.
    for (const reference of [base, `${base}-${crypto.randomUUID().slice(0, 8)}`]) {
      const { error } = await admin
        .from("rp_lease_occupants")
        .insert({ lease_id: leaseId, full_name: fullName, id_check_reference: reference });
      if (!error) {
        revalidatePath("/admin/tenants", "layout");
        return { success: true };
      }
      if (error.code !== "23505") return { success: false, error: error.message };
    }
    return { success: false, error: "That person couldn't be added. Try again." };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "An unexpected error occurred",
    };
  }
}

/** Ask Stripe for the latest result for everyone on the lease who isn't verified. */
export async function refreshOccupantIdChecks(leaseId: string): Promise<Result> {
  try {
    if (!(await ownsLease(leaseId))) return { success: false, error: "Lease not found" };

    const { data: occupants, error } = await createAdminClient()
      .from("rp_lease_occupants")
      .select("id_check_reference")
      .eq("lease_id", leaseId)
      .neq("id_check_status", "verified");
    if (error) return { success: false, error: error.message };

    for (const { id_check_reference } of occupants ?? []) {
      await syncOccupantIdCheck(id_check_reference);
    }
    revalidatePath("/admin/tenants", "layout");
    return { success: true };
  } catch (error) {
    console.error("Occupant ID checks not refreshed:", error);
    return { success: false, error: "Stripe couldn't be checked. Try again in a minute." };
  }
}
