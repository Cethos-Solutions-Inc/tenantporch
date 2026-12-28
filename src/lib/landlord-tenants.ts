import { SupabaseClient } from "@supabase/supabase-js";

/** Whether the tenant is on a lease for one of this landlord's properties. */
export async function isLandlordsTenant(
  supabase: SupabaseClient,
  landlordId: string,
  tenantId: string
): Promise<boolean> {
  const { data } = await supabase
    .from("rp_lease_tenants")
    .select("user_id, rp_leases!inner(rp_properties!inner(landlord_id))")
    .eq("user_id", tenantId)
    .eq("rp_leases.rp_properties.landlord_id", landlordId)
    .limit(1);
  return !!data?.length;
}
