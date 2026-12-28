import type { SupabaseClient } from "@supabase/supabase-js";
import { documentUrl, removeDocumentFile, storeDocumentFile } from "@/lib/property-documents";
import type { SigningRequest } from "./types";

const FILED = "saved_to_documents";
const OPEN_LEASES = ["active", "draft"];

export interface Fileable {
  request: SigningRequest;
  lease: { id: string; property_id: string };
  /** Saved before, so its absence means the landlord deleted it. */
  filedBefore: boolean;
}

const categoryOf = (title: string) =>
  /\b(lease|tenancy agreement|rental agreement)\b/i.test(title) &&
  !/\b(addendum|amendment|amending|notice|termination)\b/i.test(title)
    ? "lease"
    : "other";

/**
 * Signed PDFs that aren't under Documents and can be: the people who signed as
 * tenants are on exactly one open lease with this landlord. Inspection reports
 * are left out, because the property page lists them. Needs the service role.
 */
export async function listFileable(db: SupabaseClient, landlordId: string): Promise<Fileable[]> {
  const { data: requests, error } = await db
    .from("rp_pdf_signing_requests")
    .select("*")
    .eq("landlord_id", landlordId)
    .eq("status", "completed");
  if (error) throw new Error(error.message);
  if (!requests.length) return [];
  const ids = requests.map((request) => request.id as string);

  const [signers, events, documents, inspections, leases] = await Promise.all([
    db.from("rp_pdf_signing_signers").select("request_id, email").eq("role", "tenant").in("request_id", ids),
    db.from("rp_pdf_signing_events").select("request_id").eq("action", FILED).in("request_id", ids),
    db.from("rp_documents").select("id").in("id", ids),
    db.from("rp_inspections").select("signing_request_id").in("signing_request_id", ids),
    db
      .from("rp_leases")
      .select("id, property_id, rp_properties!inner(landlord_id), rp_lease_tenants(rp_users(email))")
      .eq("rp_properties.landlord_id", landlordId)
      .in("status", OPEN_LEASES),
  ]);
  for (const result of [signers, events, documents, inspections, leases]) {
    if (result.error) throw new Error(result.error.message);
  }

  const filed = new Set(documents.data!.map((doc) => doc.id));
  const reports = new Set(inspections.data!.map((row) => row.signing_request_id));
  const filedBefore = new Set(events.data!.map((event) => event.request_id));
  const tenantsOf = (lease: { rp_lease_tenants: unknown }) =>
    (lease.rp_lease_tenants as { rp_users: { email: string } | null }[]).map((link) =>
      link.rp_users?.email.trim().toLowerCase()
    );

  return (requests as SigningRequest[]).flatMap((request) => {
    if (filed.has(request.id) || reports.has(request.id)) return [];
    const emails = signers
      .data!.filter((signer) => signer.request_id === request.id)
      .map((signer) => signer.email.trim().toLowerCase());
    const matches = leases.data!.filter((lease) =>
      tenantsOf(lease).some((email) => email && emails.includes(email))
    );
    if (matches.length !== 1) return [];
    const [{ id, property_id }] = matches;
    return [{ request, lease: { id, property_id }, filedBefore: filedBefore.has(request.id) }];
  });
}

/** Puts a copy of the signed PDF under Documents, where the lease's tenants can open it too. */
export async function fileSignedPdf(
  db: SupabaseClient,
  landlordId: string,
  { request, lease }: Fileable,
  bucket: string
) {
  const { data: pdf, error } = await db.storage.from(bucket).download(request.signed_path!);
  if (error || !pdf) throw new Error("The signed PDF could not be loaded");

  // The document takes the request's id, so a request can only be filed once.
  const id = request.id;
  const file = new File([pdf], "signed.pdf", { type: "application/pdf" });
  const uploadError = await storeDocumentFile(lease.property_id, id, file, { replace: true });
  if (uploadError) throw new Error(`The signed PDF could not be saved: ${uploadError.message}`);

  const { error: insertError } = await db.from("rp_documents").insert({
    id,
    property_id: lease.property_id,
    lease_id: lease.id,
    uploaded_by: landlordId,
    category: categoryOf(request.title),
    title: `${request.title} (signed)`,
    file_url: documentUrl(id),
    file_size: file.size,
    mime_type: file.type,
    visible_to_tenant: true,
  });
  if (insertError?.code === "23505") return;
  if (insertError) {
    await removeDocumentFile(lease.property_id, id);
    throw new Error(insertError.message);
  }
  const { error: eventError } = await db
    .from("rp_pdf_signing_events")
    .insert({ request_id: id, action: FILED });
  if (eventError) console.error("PDF signing event not saved", FILED, eventError.message);
}
