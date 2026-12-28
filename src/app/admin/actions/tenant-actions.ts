"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isLandlordsTenant } from "@/lib/landlord-tenants";
import { saveIdDocument } from "@/lib/id-documents";
import { revalidatePath } from "next/cache";
import { createNotification } from "@/lib/notifications";

/**
 * Save structured ID information for a tenant (admin-side).
 */
export async function saveTenantIdInfo(formData: FormData) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Not authenticated" };
    }

    const { data: rpUser } = await supabase
      .from("rp_users")
      .select("id, role")
      .eq("auth_id", user.id)
      .single();

    if (!rpUser || rpUser.role !== "landlord") {
      return { success: false, error: "Not authorized" };
    }

    const tenantId = formData.get("tenant_id") as string;
    const idType = formData.get("id_type") as string;
    const idNumber = formData.get("id_number") as string;
    const idPlaceOfIssue = formData.get("id_place_of_issue") as string;
    const idExpiryDate = formData.get("id_expiry_date") as string;
    const idNameOnDocument = formData.get("id_name_on_document") as string;

    if (!tenantId || !idType || !idNumber || !idNameOnDocument) {
      return { success: false, error: "Required fields: ID type, number, and name on document" };
    }

    if (!(await isLandlordsTenant(supabase, rpUser.id, tenantId))) {
      return { success: false, error: "Tenant not found on your leases" };
    }

    // Landlords have no UPDATE policy on tenants' rows, so write with the
    // service role now that the lease is checked.
    const { error: updateError } = await createAdminClient()
      .from("rp_users")
      .update({
        id_type: idType,
        id_number: idNumber,
        id_place_of_issue: idPlaceOfIssue || null,
        id_expiry_date: idExpiryDate || null,
        id_name_on_document: idNameOnDocument,
        id_document_status: "pending",
        id_uploaded_at: new Date().toISOString(),
      })
      .eq("id", tenantId);

    if (updateError) {
      return { success: false, error: updateError.message };
    }

    revalidatePath(`/admin/tenants/${tenantId}`);
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "An unexpected error occurred",
    };
  }
}

/**
 * Upload ID document photo for a tenant (admin-side).
 */
export async function uploadTenantId(formData: FormData) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Not authenticated" };
    }

    const { data: rpUser } = await supabase
      .from("rp_users")
      .select("id, role")
      .eq("auth_id", user.id)
      .single();

    if (!rpUser || rpUser.role !== "landlord") {
      return { success: false, error: "Not authorized" };
    }

    const tenantId = formData.get("tenant_id") as string;
    const file = formData.get("file") as File;

    if (!tenantId || !file) {
      return { success: false, error: "Tenant ID and file are required" };
    }

    // Validate file type
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
    if (!allowedTypes.includes(file.type)) {
      return { success: false, error: "File must be JPEG, PNG, WebP, or PDF" };
    }

    // Max 10MB
    if (file.size > 10 * 1024 * 1024) {
      return { success: false, error: "File must be under 10MB" };
    }

    if (!(await isLandlordsTenant(supabase, rpUser.id, tenantId))) {
      return { success: false, error: "Tenant not found on your leases" };
    }

    const saved = await saveIdDocument(tenantId, file);
    if ("error" in saved) {
      return { success: false, error: saved.error };
    }

    revalidatePath(`/admin/tenants/${tenantId}`);
    return { success: true, url: saved.url };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "An unexpected error occurred",
    };
  }
}

/**
 * Approve or reject a tenant's ID document (admin-side).
 */
export async function reviewTenantId(tenantId: string, action: "approved" | "rejected") {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Not authenticated" };
    }

    const { data: rpUser } = await supabase
      .from("rp_users")
      .select("id, role")
      .eq("auth_id", user.id)
      .single();

    if (!rpUser || rpUser.role !== "landlord") {
      return { success: false, error: "Not authorized" };
    }

    if (action !== "approved" && action !== "rejected") {
      return { success: false, error: "Invalid review" };
    }

    if (!(await isLandlordsTenant(supabase, rpUser.id, tenantId))) {
      return { success: false, error: "Tenant not found on your leases" };
    }

    const { data: updated, error: updateError } = await createAdminClient()
      .from("rp_users")
      .update({
        id_document_status: action,
        id_reviewed_at: new Date().toISOString(),
        id_reviewed_by: rpUser.id,
      })
      .eq("id", tenantId)
      .select("id");

    if (updateError) {
      return { success: false, error: updateError.message };
    }

    if (!updated?.length) {
      return { success: false, error: "The ID review could not be saved" };
    }

    // Notify tenant
    await createNotification({
      userId: tenantId,
      type: "general",
      title: action === "approved" ? "ID Verified" : "ID Rejected",
      body:
        action === "approved"
          ? "Your identification document has been verified by your landlord."
          : "Your identification document was not accepted. Please upload a clearer photo or a different document.",
    });

    revalidatePath(`/admin/tenants/${tenantId}`);
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "An unexpected error occurred",
    };
  }
}
