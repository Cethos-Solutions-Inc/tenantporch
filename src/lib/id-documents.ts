import { createAdminClient } from "@/lib/supabase/admin";

const BUCKET = "rp-id-documents";
const LINK_SECONDS = 60 * 60;
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

/**
 * Store a person's ID photo in the private bucket and mark it for review.
 * Uses the service role: the caller must have checked access to this user.
 */
export async function saveIdDocument(
  userId: string,
  file: File
): Promise<{ url: string } | { error: string }> {
  const ext = EXTENSIONS[file.type];
  if (!ext) return { error: "File must be JPEG, PNG, WebP, or PDF" };

  const admin = createAdminClient();
  const path = `${userId}/${Date.now()}.${ext}`;
  const { error: uploadError } = await admin.storage
    .from(BUCKET)
    .upload(path, file, { contentType: file.type });
  if (uploadError) return { error: uploadError.message };

  const { error: updateError } = await admin
    .from("rp_users")
    .update({
      id_document_url: path,
      id_document_status: "pending",
      id_uploaded_at: new Date().toISOString(),
    })
    .eq("id", userId);
  if (updateError) return { error: updateError.message };

  const url = await idDocumentLink(userId, path);
  return url ? { url } : { error: "The file was saved but can't be shown yet" };
}

/**
 * A link to a stored ID photo that works for an hour. People can edit their own
 * rp_users row, so a path outside that person's own folder is refused.
 */
export async function idDocumentLink(
  userId: string,
  path: string | null
): Promise<string | null> {
  if (!path?.startsWith(`${userId}/`) || path.includes("..")) return null;
  const { data } = await createAdminClient()
    .storage.from(BUCKET)
    .createSignedUrl(path, LINK_SECONDS);
  return data?.signedUrl ?? null;
}
