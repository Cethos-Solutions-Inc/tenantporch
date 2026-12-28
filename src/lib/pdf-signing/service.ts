import { createHash, randomBytes, randomUUID } from "crypto";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { canText, sendText, shorten } from "@/lib/texting/service";
import { sendSignedCopy, sendSigningLink } from "./emails";
import { fileSignedPdf, listFileable } from "./filing";
import { buildSignedPdf } from "./stamp";
import { answerOf, type ReportAnswer, type Signer, type SigningRequest } from "./types";

const BUCKET = "rp-signed-pdfs";

/** Next caches fetches by default, and a stale signing status must never be used. */
const createAdminClient = () =>
  createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) } }
  );

type Db = ReturnType<typeof createAdminClient>;
export type RequestWithSigners = SigningRequest & { signers: Signer[] };
export interface Client {
  ip: string | null;
  userAgent: string | null;
}

export const sha256 = (data: Uint8Array | string) =>
  createHash("sha256").update(data).digest("hex");

export function clientOf(headers: Headers): Client {
  return {
    ip: headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0].trim() ?? null,
    userAgent: headers.get("user-agent")?.slice(0, 400) ?? null,
  };
}

/** The signed-in landlord, or null. */
export async function currentLandlord() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from("rp_users")
    .select("id, first_name, last_name, email, role")
    .eq("auth_id", user.id)
    .single();
  return data?.role === "landlord" ? data : null;
}

async function logEvent(
  db: Db,
  requestId: string,
  action: string,
  extra: { signerId?: string; client?: Client; detail?: string } = {}
) {
  const { error } = await db.from("rp_pdf_signing_events").insert({
    request_id: requestId,
    signer_id: extra.signerId ?? null,
    action,
    ip_address: extra.client?.ip ?? null,
    user_agent: extra.client?.userAgent ?? null,
    detail: extra.detail ?? null,
  });
  if (error) console.error("PDF signing event not saved", action, error.message);
}

async function withSigners(db: Db, request: SigningRequest): Promise<RequestWithSigners> {
  const { data, error } = await db
    .from("rp_pdf_signing_signers")
    .select("*")
    .eq("request_id", request.id)
    .order("signing_order");
  if (error) throw new Error(error.message);
  return { ...request, signers: data as Signer[] };
}

export async function listRequests(landlordId: string) {
  const db = createAdminClient();
  const { data, error } = await db
    .from("rp_pdf_signing_requests")
    .select("*")
    .eq("landlord_id", landlordId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return Promise.all((data as SigningRequest[]).map((request) => withSigners(db, request)));
}

export async function getOwnRequest(id: string, landlordId: string) {
  const db = createAdminClient();
  const { data } = await db
    .from("rp_pdf_signing_requests")
    .select("*")
    .eq("id", id)
    .eq("landlord_id", landlordId)
    .maybeSingle();
  return data ? withSigners(db, data as SigningRequest) : null;
}

export async function downloadPdf(path: string) {
  const { data, error } = await createAdminClient().storage.from(BUCKET).download(path);
  if (error || !data) throw new Error("The PDF could not be loaded");
  return new Uint8Array(await data.arrayBuffer());
}

async function landlordContact(db: Db, landlordId: string) {
  const { data } = await db
    .from("rp_users")
    .select("first_name, last_name, email")
    .eq("id", landlordId)
    .single();
  if (!data) throw new Error("Landlord not found");
  return { name: `${data.first_name} ${data.last_name}`.trim(), email: data.email as string };
}

/** Texts a signer who gave a mobile number. Null when no text was due. */
async function textSigner(
  request: SigningRequest,
  signer: Signer,
  text: { body: string; secret?: string }
) {
  if (!signer.phone || !(await canText(request.landlord_id, "documents"))) return null;
  return sendText({
    landlordId: request.landlord_id,
    name: signer.name,
    phone: signer.phone,
    kind: "documents",
    ...text,
  });
}

/** Sends a fresh link by email, and by text when there is a number. Any link sent to this signer before stops working. */
async function invite(db: Db, request: RequestWithSigners, signer: Signer) {
  const token = randomBytes(32).toString("base64url");
  const { data: invited, error } = await db
    .from("rp_pdf_signing_signers")
    .update({
      status: "invited",
      token_hash: sha256(token),
      invited_at: new Date().toISOString(),
      email_error: null,
      ...(signer.phone ? { text_error: null } : {}),
    })
    .eq("id", signer.id)
    .neq("status", "signed")
    .select("id");
  if (error) throw new Error(error.message);
  if (!invited?.length) return null;

  const url = `${request.app_origin}/sign/pdf/${token}`;
  const landlord = await landlordContact(db, request.landlord_id);
  const emailError = await sendSigningLink({
    to: signer.email,
    name: signer.name,
    title: request.title,
    landlordName: landlord.name,
    landlordEmail: landlord.email,
    url,
    expiresAt: request.expires_at,
    othersSigned: signer.signing_order > 1,
  });
  if (emailError) {
    await db
      .from("rp_pdf_signing_signers")
      .update({ email_error: emailError })
      .eq("id", signer.id);
  }
  await logEvent(db, request.id, emailError ? "link_email_failed" : "link_emailed", {
    signerId: signer.id,
    detail: emailError ?? signer.email,
  });

  const text = await textSigner(request, signer, {
    body: `"${shorten(request.title)}" is ready for you to sign. This link is only for you:`,
    secret: url,
  });
  if (text) {
    if (!text.ok) {
      await db.from("rp_pdf_signing_signers").update({ text_error: text.error }).eq("id", signer.id);
    }
    await logEvent(db, request.id, text.ok ? "link_texted" : "link_text_failed", {
      signerId: signer.id,
      detail: text.ok ? signer.phone! : text.error,
    });
  }
  return emailError;
}

export async function createRequest(input: {
  landlordId: string;
  title: string;
  origin: string;
  pdf: Uint8Array;
  signers: (Pick<Signer, "role" | "name" | "email" | "fields"> & {
    phone?: string;
    /** Given when this person signed in the app just now, so they need no link. */
    signature?: { name: string; image: string; client: Client };
  })[];
}) {
  const db = createAdminClient();
  const id = randomUUID();
  const path = `${id}/original.pdf`;
  const upload = await db.storage
    .from(BUCKET)
    .upload(path, input.pdf, { contentType: "application/pdf" });
  if (upload.error) throw new Error(`The PDF could not be saved: ${upload.error.message}`);

  const { data: request, error } = await db
    .from("rp_pdf_signing_requests")
    .insert({
      id,
      landlord_id: input.landlordId,
      title: input.title,
      app_origin: input.origin,
      original_path: path,
      original_sha256: sha256(input.pdf),
      expires_at: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  const { error: signerError } = await db.from("rp_pdf_signing_signers").insert(
    input.signers.map(({ signature, ...signer }, i) => ({
      ...signer,
      request_id: id,
      signing_order: i + 1,
      // Every row needs the same columns: a bulk insert fills gaps with null.
      status: signature ? "signed" : "waiting",
      signed_at: signature ? new Date().toISOString() : null,
      signed_name: signature?.name ?? null,
      signature_image: signature?.image ?? null,
      ip_address: signature?.client.ip ?? null,
      user_agent: signature?.client.userAgent ?? null,
    }))
  );
  if (signerError) {
    await db.from("rp_pdf_signing_requests").delete().eq("id", id);
    throw new Error(signerError.message);
  }

  await logEvent(db, id, "created");
  const full = await withSigners(db, request as SigningRequest);
  for (const [i, { signature }] of Array.from(input.signers.entries())) {
    if (!signature) continue;
    const { client, name } = signature;
    await logEvent(db, id, "signed", { signerId: full.signers[i].id, client, detail: name });
  }
  const first = full.signers.find((signer) => signer.status !== "signed")!;
  return { id, emailError: await invite(db, full, first) };
}

export type SigningLink =
  | { state: "invalid" | "expired" | "cancelled" }
  | { state: "open" | "signed"; request: RequestWithSigners; signer: Signer };

export async function openLink(token: string): Promise<SigningLink> {
  const db = createAdminClient();
  const { data: signer } = await db
    .from("rp_pdf_signing_signers")
    .select("*")
    .eq("token_hash", sha256(token))
    .maybeSingle();
  if (!signer) return { state: "invalid" };
  const { data: request } = await db
    .from("rp_pdf_signing_requests")
    .select("*")
    .eq("id", signer.request_id)
    .single();
  if (!request) return { state: "invalid" };
  if (request.status === "cancelled") return { state: "cancelled" };
  const signed = signer.status === "signed";
  if (!signed && new Date(request.expires_at) < new Date()) return { state: "expired" };
  return {
    state: signed ? "signed" : "open",
    request: await withSigners(db, request as SigningRequest),
    signer: signer as Signer,
  };
}

export async function recordView(signer: Signer, client: Client) {
  const db = createAdminClient();
  if (!signer.viewed_at) {
    await db
      .from("rp_pdf_signing_signers")
      .update({ viewed_at: new Date().toISOString() })
      .eq("id", signer.id)
      .is("viewed_at", null);
  }
  await logEvent(db, signer.request_id, "opened", { signerId: signer.id, client });
}

export async function sign(
  token: string,
  signature: { name: string; image: string; initials: string | null; answer: ReportAnswer | null },
  client: Client
): Promise<{ ok: true } | { ok: false; error: string }> {
  const link = await openLink(token);
  if (link.state !== "open") {
    return { ok: false, error: "This link can no longer be used to sign. Reload the page for details." };
  }
  const { request, signer } = link;
  if (signer.fields.some((field) => field.type === "initials") && !signature.initials) {
    return { ok: false, error: "Please add your initials." };
  }
  const asked = signer.fields.some((field) => field.type === "agree");
  const { answer } = signature;
  if (asked && (!answer || (!answer.agreed && !answer.reasons))) {
    return { ok: false, error: "Please say whether you agree with the report, and why if you don't." };
  }
  const db = createAdminClient();

  // Never take a signature on a file that differs from the one that was sent.
  if (sha256(await downloadPdf(request.original_path)) !== request.original_sha256) {
    await logEvent(db, request.id, "document_changed", { signerId: signer.id });
    return { ok: false, error: "This document can't be signed. Please contact your landlord." };
  }

  const { data: signed, error } = await db
    .from("rp_pdf_signing_signers")
    .update({
      status: "signed",
      signed_at: new Date().toISOString(),
      signed_name: signature.name,
      signature_image: signature.image,
      initials_image: signature.initials,
      // Left out otherwise, so ordinary signing doesn't depend on these columns.
      ...(asked && answer
        ? { report_agreed: answer.agreed, report_reasons: answer.agreed ? null : answer.reasons }
        : {}),
      ip_address: client.ip,
      user_agent: client.userAgent,
    })
    .eq("id", signer.id)
    .eq("status", "invited")
    .eq("token_hash", sha256(token))
    .select("id");
  if (error) return { ok: false, error: "Your signature could not be saved. Please try again." };
  if (!signed?.length) return { ok: false, error: "This document was already signed with this link." };
  await logEvent(db, request.id, "signed", { signerId: signer.id, client, detail: signature.name });

  // The signature is saved. A failure from here on is the landlord's to retry.
  try {
    await advance(request.id, request.landlord_id);
  } catch (error) {
    console.error("PDF signing could not continue", request.id, error);
    await logEvent(db, request.id, "next_step_failed", {
      detail: error instanceof Error ? error.message : String(error),
    });
  }
  return { ok: true };
}

/**
 * Does whatever the request needs next: emails the next signer a link, or
 * makes and emails the signed copy. Safe to repeat. Returns email problems.
 */
export async function advance(requestId: string, landlordId: string): Promise<string | null> {
  const db = createAdminClient();
  const request = await getOwnRequest(requestId, landlordId);
  if (!request) throw new Error("Signing request not found");
  if (request.status === "cancelled") throw new Error("This signing request was cancelled");

  const next = request.signers.find((signer) => signer.status !== "signed");
  if (next) {
    if (new Date(request.expires_at) < new Date()) {
      throw new Error("This signing request has expired. Please send the document again.");
    }
    return invite(db, request, next);
  }

  let pdf: Uint8Array;
  const firstTime = request.status !== "completed";
  if (request.status === "completed") {
    pdf = await downloadPdf(request.signed_path!);
  } else {
    const { data: events, error: eventsError } = await db
      .from("rp_pdf_signing_events")
      .select("action, signer_id, ip_address, detail, created_at")
      .eq("request_id", request.id)
      .order("id");
    if (eventsError) throw new Error(eventsError.message);
    pdf = await buildSignedPdf(
      await downloadPdf(request.original_path),
      request,
      request.signers,
      events
    );
    const path = `${request.id}/signed.pdf`;
    const upload = await db.storage
      .from(BUCKET)
      .upload(path, pdf, { contentType: "application/pdf", upsert: true });
    if (upload.error) throw new Error(`The signed PDF could not be saved: ${upload.error.message}`);
    const { error } = await db
      .from("rp_pdf_signing_requests")
      .update({
        status: "completed",
        signed_path: path,
        signed_sha256: sha256(pdf),
        completed_at: new Date().toISOString(),
      })
      .eq("id", request.id);
    if (error) throw new Error(error.message);
    await logEvent(db, request.id, "completed", { detail: sha256(pdf) });
    await fileSignedPdfs(landlordId);
  }

  const landlord = await landlordContact(db, request.landlord_id);
  const problems: string[] = [];
  const notes = request.signers.flatMap((signer) => {
    const answer = answerOf(signer);
    if (!answer) return [];
    return answer.agreed
      ? `${signer.name} agreed with the report.`
      : `${signer.name} disagreed with the report, for these reasons: ${answer.reasons}`;
  });
  for (const signer of request.signers) {
    const emailError = await sendSignedCopy({
      to: signer.email,
      name: signer.name,
      title: request.title,
      landlordEmail: landlord.email,
      notes,
      filename: pdfFilename(request.title, true),
      pdf: Buffer.from(pdf),
    });
    if (emailError) problems.push(`${signer.email}: ${emailError}`);
    await db
      .from("rp_pdf_signing_signers")
      .update({ email_error: emailError })
      .eq("id", signer.id);
    await logEvent(db, request.id, emailError ? "copy_email_failed" : "copy_emailed", {
      signerId: signer.id,
      detail: emailError ?? signer.email,
    });
    if (firstTime && !emailError) {
      await textSigner(request, signer, {
        body: `Everyone has signed "${shorten(request.title)}". The signed copy is in your email.`,
      });
    }
  }
  return problems.length ? problems.join("; ") : null;
}

/** Ids of signed PDFs that could be under Documents but aren't. */
export async function listUnfiled(landlordId: string) {
  const fileable = await listFileable(createAdminClient(), landlordId);
  return fileable.map(({ request }) => request.id);
}

/** Puts one signed PDF under Documents because the landlord asked for it. */
export async function saveToDocuments(requestId: string, landlordId: string) {
  const db = createAdminClient();
  const found = (await listFileable(db, landlordId)).find(({ request }) => request.id === requestId);
  if (!found) throw new Error("This PDF is already under Documents, or its tenant isn't on one open lease");
  await fileSignedPdf(db, landlordId, found, BUCKET);
}

/**
 * Puts every new signed PDF under Documents. Run when signing finishes and when
 * a tenant joins a lease, since people often sign before they have a login.
 * Never throws: the landlord can still save the PDF from the Sign a PDF page.
 */
export async function fileSignedPdfs(landlordId: string) {
  try {
    const db = createAdminClient();
    for (const found of await listFileable(db, landlordId)) {
      if (!found.filedBefore) await fileSignedPdf(db, landlordId, found, BUCKET);
    }
  } catch (error) {
    console.error("Signed PDFs not saved to Documents", landlordId, error);
  }
}

export async function cancelRequest(requestId: string, landlordId: string) {
  const db = createAdminClient();
  const { data, error } = await db
    .from("rp_pdf_signing_requests")
    .update({ status: "cancelled" })
    .eq("id", requestId)
    .eq("landlord_id", landlordId)
    .eq("status", "sent")
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error("This signing request can't be cancelled");
  await logEvent(db, requestId, "cancelled");
}

export function pdfFilename(title: string, signed: boolean) {
  const slug = title.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "") || "Document";
  return `${slug}${signed ? "_Signed" : ""}.pdf`;
}
