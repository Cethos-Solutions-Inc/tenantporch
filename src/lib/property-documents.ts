import { createAdminClient } from "@/lib/supabase/admin";

const BUCKET = "rp-property-documents";
const LINK_SECONDS = 60;

/** Vercel refuses request bodies over 4.5 MB, so stay under that. */
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;

const storagePath = (propertyId: string, documentId: string) =>
  `${propertyId}/${documentId}`;

/** The address to save as a document's file_url. It checks access on each visit. */
export const documentUrl = (documentId: string) => `/api/documents/${documentId}`;

// These use the service role: the caller must have checked access first.

export async function storeDocumentFile(
  propertyId: string,
  documentId: string,
  file: File,
  { replace = false } = {}
) {
  const { error } = await createAdminClient()
    .storage.from(BUCKET)
    .upload(storagePath(propertyId, documentId), file, {
      contentType: file.type || "application/octet-stream",
      upsert: replace,
    });
  return error;
}

export async function removeDocumentFile(propertyId: string, documentId: string) {
  const { error } = await createAdminClient()
    .storage.from(BUCKET)
    .remove([storagePath(propertyId, documentId)]);
  return error;
}

export async function documentFileLink(propertyId: string, documentId: string) {
  const { data } = await createAdminClient()
    .storage.from(BUCKET)
    .createSignedUrl(storagePath(propertyId, documentId), LINK_SECONDS);
  return data?.signedUrl ?? null;
}
