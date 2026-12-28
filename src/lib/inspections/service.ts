import { randomUUID } from "crypto";
import { cancelRequest, createRequest, getOwnRequest, type Client, type RequestWithSigners } from "@/lib/pdf-signing/service";
import { ALBERTA_TIME, MAX_PDF_BYTES } from "@/lib/pdf-signing/types";
import { createDb } from "@/lib/texting/service";
import { buildInspectionPdf } from "./report";
import { blankInspection } from "./template";
import { inspectionSchema, missingFrom, type InspectionData } from "./types";

const PHOTOS = "rp-inspection-photos";

interface Person {
  name: string;
  email: string;
}
interface LeaseInfo {
  id: string;
  propertyId: string;
  start: string;
  moveIn: string | null;
  premises: string;
  tenants: Person[];
}
export interface Inspection {
  id: string;
  lease: LeaseInfo;
  data: InspectionData;
  /** The report as sent for signing; null while it can still be changed. */
  request: RequestWithSigners | null;
  /** Being sent right now, or a send that was cut off. */
  sending: boolean;
}

/** Leases on this landlord's own properties. */
async function leasesOf(landlordId: string, leaseId?: string): Promise<(LeaseInfo & { status: string })[]> {
  const db = createDb();
  let query = db
    .from("rp_leases")
    .select(
      "id, status, start_date, move_in_date, property_id, rp_properties!inner(landlord_id, address_line1, address_line2, city, province_state, postal_code, unit_description), rp_lease_tenants(is_primary_contact, rp_users(first_name, last_name, email))"
    )
    .eq("rp_properties.landlord_id", landlordId);
  if (leaseId) query = query.eq("id", leaseId);
  const { data, error } = await query.order("start_date", { ascending: false });
  if (error) throw new Error(error.message);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data as any[]).map((row) => {
    const p = row.rp_properties;
    const unit = p.unit_description ? ` (${p.unit_description})` : "";
    return {
      id: row.id,
      status: row.status,
      propertyId: row.property_id,
      start: row.start_date,
      moveIn: row.move_in_date,
      premises: `${[p.address_line1, p.address_line2].filter(Boolean).join(", ")}${unit}, ${p.city}, ${p.province_state} ${p.postal_code ?? ""}`.trim(),
      tenants: [...row.rp_lease_tenants]
        .sort((a, b) => Number(b.is_primary_contact) - Number(a.is_primary_contact))
        .filter((link) => link.rp_users)
        .map(({ rp_users: user }) => ({
          name: `${user.first_name} ${user.last_name}`.trim(),
          email: user.email,
        })),
    };
  });
}

/** Current leases (of one property, if given), each with its move-in inspection if one was started. */
export async function listInspections(landlordId: string, propertyId?: string) {
  const leases = (await leasesOf(landlordId)).filter((lease) => !propertyId || lease.propertyId === propertyId);
  const { data, error } = await createDb()
    .from("rp_inspections")
    .select("id, lease_id, signing_request_id")
    .eq("inspection_type", "move_in")
    .in("lease_id", leases.map((lease) => lease.id));
  if (error) throw new Error(error.message);
  const rows = await Promise.all(
    leases.map(async (lease) => {
      const row = data.find((r) => r.lease_id === lease.id);
      const request = row?.signing_request_id ? await getOwnRequest(row.signing_request_id, landlordId) : null;
      return { lease, id: (row?.id as string | undefined) ?? null, request: request?.status === "cancelled" ? null : request };
    })
  );
  return rows.filter((row) => row.id || ["active", "draft"].includes(row.lease.status));
}

export async function startInspection(leaseId: string, landlord: { id: string; name: string }) {
  const db = createDb();
  const [lease] = await leasesOf(landlord.id, leaseId);
  if (!lease) throw new Error("Lease not found");
  const find = () =>
    db.from("rp_inspections").select("id").eq("lease_id", leaseId).eq("inspection_type", "move_in").maybeSingle();
  const existing = await find();
  if (existing.data) return existing.data.id as string;

  const { data: inventory, error: inventoryError } = await db
    .from("rp_inventory_items")
    .select("item_name, quantity, room")
    .eq("property_id", lease.propertyId)
    .order("item_name");
  if (inventoryError) throw new Error(inventoryError.message);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: ALBERTA_TIME });
  const { data, error } = await db
    .from("rp_inspections")
    .insert({
      property_id: lease.propertyId,
      lease_id: leaseId,
      inspection_type: "move_in",
      inspection_date: today,
      data: blankInspection({
        inventory: inventory ?? [],
        date: today,
        possessionDate: lease.moveIn ?? lease.start,
        landlordName: landlord.name,
        tenantName: lease.tenants.map((tenant) => tenant.name).join(", ").slice(0, 120),
      }),
    })
    .select("id")
    .single();
  if (error) {
    // Two taps at once: the other one made it.
    const other = await find();
    if (other.data) return other.data.id as string;
    throw new Error(error.message);
  }
  return data.id as string;
}

export async function getInspection(id: string, landlordId: string): Promise<Inspection | null> {
  const { data: row } = await createDb()
    .from("rp_inspections")
    .select("id, lease_id, data, status, signing_request_id")
    .eq("id", id)
    .maybeSingle();
  if (!row?.data || !row.lease_id) return null;
  const [lease] = await leasesOf(landlordId, row.lease_id);
  if (!lease) return null;
  const request = row.signing_request_id ? await getOwnRequest(row.signing_request_id, landlordId) : null;
  const inspection = { id: row.id, lease, data: inspectionSchema.parse(row.data) };
  if (request?.status === "cancelled") {
    // Cancelled from the Sign a PDF page: the report can be changed again.
    await reopen(row.id);
    return { ...inspection, request: null, sending: false };
  }
  return { ...inspection, request, sending: !request && row.status !== "draft" };
}

async function reopen(id: string) {
  const { error } = await createDb()
    .from("rp_inspections")
    .update({ status: "draft", signing_request_id: null, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

const LOCKED = "This report was already sent for signing, so it can't be changed.";

export async function saveInspection(inspection: Inspection, data: InspectionData) {
  if (inspection.request) throw new Error(LOCKED);
  const { data: saved, error } = await createDb()
    .from("rp_inspections")
    .update({
      data,
      ...(data.date ? { inspection_date: data.date } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", inspection.id)
    .eq("status", "draft")
    .select("id");
  if (error) throw new Error(error.message);
  if (!saved?.length) throw new Error(LOCKED);
}

const photoPath = (inspectionId: string, photoId: string, size: "full" | "small") =>
  `${inspectionId}/${photoId}-${size}.jpg`;

export async function storePhoto(inspection: Inspection, full: File, small: File) {
  if (inspection.request) throw new Error(LOCKED);
  const id = randomUUID();
  const bucket = createDb().storage.from(PHOTOS);
  const results = await Promise.all(
    ([["full", full], ["small", small]] as const).map(([size, file]) =>
      bucket.upload(photoPath(inspection.id, id, size), file, { contentType: "image/jpeg" })
    )
  );
  const failed = results.find((result) => result.error);
  if (failed) throw new Error(`The photo could not be saved: ${failed.error!.message}`);
  return { id, addedAt: new Date().toISOString() };
}

export async function loadPhoto(inspectionId: string, photoId: string, size: "full" | "small") {
  const { data, error } = await createDb().storage.from(PHOTOS).download(photoPath(inspectionId, photoId, size));
  if (error || !data) throw new Error("A photo could not be loaded. Try again, or remove it from the report.");
  return new Uint8Array(await data.arrayBuffer());
}

export async function reportPdf(inspection: Inspection, landlordName: string) {
  return buildInspectionPdf({
    premises: inspection.lease.premises,
    leaseStart: inspection.lease.start,
    landlord: landlordName,
    tenants: inspection.lease.tenants.map((tenant) => tenant.name),
    data: inspection.data,
    photo: (id) => loadPhoto(inspection.id, id, "small"),
  });
}

/** Signs for the landlord, then emails each tenant in turn a link to sign. */
export async function sendInspection(input: {
  inspection: Inspection;
  landlord: { id: string; name: string; email: string };
  signature: { name: string; image: string; client: Client };
  origin: string;
}) {
  const { inspection, landlord } = input;
  if (inspection.request) throw new Error(LOCKED);
  const missing = missingFrom(inspection.data);
  if (missing.length) throw new Error(`${missing.join(". ")}.`);
  const { tenants } = inspection.lease;
  if (!tenants.length) throw new Error("Add the tenant to this lease first");
  if (tenants.some((tenant) => !tenant.name || !tenant.email)) {
    throw new Error("Every tenant on the lease needs a name and an email address");
  }

  const db = createDb();
  const release = () => db.from("rp_inspections").update({ status: "draft" }).eq("id", inspection.id);
  // Only one of two quick taps gets past this, and later saves are refused.
  const { data: claimed, error } = await db
    .from("rp_inspections")
    .update({ status: "completed" })
    .eq("id", inspection.id)
    .eq("status", "draft")
    .select("data");
  if (error) throw new Error(error.message);
  if (!claimed?.length) throw new Error("This report is already being sent. Reload the page.");

  let result: Awaited<ReturnType<typeof createRequest>>;
  try {
    // A save may have landed after the page was read, so sign what is stored now.
    const data = inspectionSchema.parse(claimed[0].data);
    const { pdf, landlordFields, tenantFields } = await reportPdf({ ...inspection, data }, landlord.name);
    if (pdf.length > MAX_PDF_BYTES) throw new Error("The photos make this report too big to send. Remove a few and try again.");
    result = await createRequest({
      landlordId: landlord.id,
      title: `Move-in inspection report, ${inspection.lease.premises.split(",")[0]}`.slice(0, 150),
      origin: input.origin,
      pdf,
      signers: [
        { role: "landlord", name: landlord.name, email: landlord.email, fields: landlordFields, signature: input.signature },
        ...tenants.map((tenant, i) => ({ role: "tenant" as const, ...tenant, fields: tenantFields[i] })),
      ],
    });
  } catch (problem) {
    await release();
    throw problem;
  }
  const { error: linkError } = await db
    .from("rp_inspections")
    .update({ signing_request_id: result.id })
    .eq("id", inspection.id);
  if (linkError) {
    await cancelRequest(result.id, landlord.id);
    await release();
    throw new Error(linkError.message);
  }
  return result;
}

/** Lets the landlord change a report nobody else has signed; the link that was sent stops working. */
export async function reopenInspection(inspection: Inspection, landlordId: string) {
  if (inspection.request) {
    if (inspection.request.signers.some((signer) => signer.role === "tenant" && signer.signed_at)) {
      throw new Error("A tenant has already signed this report, so it can't be changed.");
    }
    await cancelRequest(inspection.request.id, landlordId);
  }
  await reopen(inspection.id);
}
