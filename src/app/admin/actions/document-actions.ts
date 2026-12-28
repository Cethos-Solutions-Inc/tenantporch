"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { randomUUID } from "crypto";
import {
  MAX_DOCUMENT_BYTES,
  documentUrl,
  removeDocumentFile,
  storeDocumentFile,
} from "@/lib/property-documents";

export async function uploadDocument(formData: FormData) {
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
      .select("id")
      .eq("auth_id", user.id)
      .single();

    if (!rpUser) {
      return { success: false, error: "User profile not found" };
    }

    const propertyId = formData.get("property_id") as string;
    const category = formData.get("category") as string;
    const title = formData.get("title") as string;
    const visibleToTenant = formData.get("visible_to_tenant") === "true";
    const leaseId = (formData.get("lease_id") as string) || null;
    const file = formData.get("file") as File | null;

    if (!propertyId || !title || !category) {
      return { success: false, error: "Property, title, and category are required" };
    }

    if (!file || file.size === 0) {
      return { success: false, error: "Please select a file to upload" };
    }

    if (file.size > MAX_DOCUMENT_BYTES) {
      return { success: false, error: "File size must be under 4 MB" };
    }

    // Verify property ownership
    const { data: property } = await supabase
      .from("rp_properties")
      .select("id")
      .eq("id", propertyId)
      .eq("landlord_id", rpUser.id)
      .single();

    if (!property) {
      return { success: false, error: "Property not found or access denied" };
    }

    if (leaseId) {
      const { data: lease } = await supabase
        .from("rp_leases")
        .select("id")
        .eq("id", leaseId)
        .eq("property_id", propertyId)
        .maybeSingle();
      if (!lease) {
        return { success: false, error: "That tenant isn't on this property" };
      }
    }

    const documentId = randomUUID();
    const uploadError = await storeDocumentFile(propertyId, documentId, file);
    if (uploadError) {
      return { success: false, error: `Upload failed: ${uploadError.message}` };
    }

    // Insert document record
    const { error: insertError } = await supabase
      .from("rp_documents")
      .insert({
        id: documentId,
        property_id: propertyId,
        lease_id: leaseId,
        uploaded_by: rpUser.id,
        category,
        title,
        file_url: documentUrl(documentId),
        file_size: file.size,
        mime_type: file.type,
        visible_to_tenant: visibleToTenant,
      });

    if (insertError) {
      await removeDocumentFile(propertyId, documentId);
      return { success: false, error: insertError.message };
    }

    revalidatePath("/admin/documents");
    revalidatePath("/admin/tenants", "layout");
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "An unexpected error occurred",
    };
  }
}

export async function deleteDocument(documentId: string) {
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
      .select("id")
      .eq("auth_id", user.id)
      .single();

    if (!rpUser) {
      return { success: false, error: "User profile not found" };
    }

    // Get the document and verify ownership
    const { data: doc } = await supabase
      .from("rp_documents")
      .select("id, file_url, property_id, rp_properties(landlord_id)")
      .eq("id", documentId)
      .single();

    if (!doc) {
      return { success: false, error: "Document not found" };
    }

    const landlordId = (doc.rp_properties as any)?.landlord_id;
    if (landlordId !== rpUser.id) {
      return { success: false, error: "Access denied" };
    }

    // Delete from database
    const { error: deleteError } = await supabase
      .from("rp_documents")
      .delete()
      .eq("id", documentId);

    if (deleteError) {
      return { success: false, error: deleteError.message };
    }

    if (doc.file_url === documentUrl(doc.id)) {
      const fileError = await removeDocumentFile(doc.property_id, doc.id);
      if (fileError) console.error("Failed to remove document file", fileError);
    }

    revalidatePath("/admin/documents");
    revalidatePath("/admin/tenants", "layout");
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "An unexpected error occurred",
    };
  }
}
