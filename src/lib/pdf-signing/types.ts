export type SignerRole = "tenant" | "landlord";
/** Fields a landlord can place on an uploaded PDF. */
export type PlaceableType = "signature" | "initials" | "date";
/** The rest hold a tenant's own answer on an inspection report. */
export type FieldType = PlaceableType | "agree" | "disagree" | "reasons";

/** Whether a tenant agrees with an inspection report, and if not, why. */
export interface ReportAnswer {
  agreed: boolean;
  reasons: string | null;
}
export const MAX_REASONS = 1500;

/** Page from 0; x, y, w, h are fractions of the page from its top left. */
export interface PlacedField {
  type: FieldType;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SigningRequest {
  id: string;
  landlord_id: string;
  title: string;
  status: "sent" | "completed" | "cancelled";
  app_origin: string;
  original_path: string;
  original_sha256: string;
  signed_path: string | null;
  signed_sha256: string | null;
  expires_at: string;
  completed_at: string | null;
  created_at: string;
}

export interface Signer {
  id: string;
  request_id: string;
  role: SignerRole;
  name: string;
  email: string;
  signing_order: number;
  fields: PlacedField[];
  status: "waiting" | "invited" | "signed";
  token_hash: string | null;
  invited_at: string | null;
  viewed_at: string | null;
  signed_at: string | null;
  signed_name: string | null;
  signature_image: string | null;
  initials_image: string | null;
  ip_address: string | null;
  user_agent: string | null;
  email_error: string | null;
  /** Optional mobile number that also gets the link by text. */
  phone: string | null;
  text_error: string | null;
  report_agreed: boolean | null;
  report_reasons: string | null;
}

export interface SigningEvent {
  action: string;
  signer_id: string | null;
  ip_address: string | null;
  detail: string | null;
  created_at: string;
}

/** What someone who signed earlier put on the document. */
export interface EarlierMarks {
  fields: PlacedField[];
  signature: string;
  initials: string | null;
  date: string;
  answer: ReportAnswer | null;
}

/**
 * Alberta has stayed on UTC-6 all year since 2026. The fixed offset is used
 * instead of "America/Edmonton" because a server or browser with older time
 * zone data would show winter times an hour early. The sign is inverted in
 * this naming scheme: Etc/GMT+6 is UTC-6.
 */
export const ALBERTA_TIME = "Etc/GMT+6";

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-CA", { dateStyle: "long", timeZone: ALBERTA_TIME });

export const answerOf = (signer: Signer): ReportAnswer | null =>
  signer.report_agreed === null || signer.report_agreed === undefined
    ? null
    : { agreed: signer.report_agreed, reasons: signer.report_reasons };

/** Vercel rejects request bodies over 4.5 MB. */
export const MAX_PDF_BYTES = 4 * 1024 * 1024;

export const LANDLORD_REPORT_CONSENT =
  "This report shows what was found at the inspection. I agree to sign it electronically, and I understand that my electronic signature has the same effect as a handwritten one.";

/** Used on inspection reports, where the tenant may disagree with what is written. */
export const REPORT_CONSENT =
  "I have read this report, and my answer above is my own statement about it. I agree to sign it electronically, and I understand that my electronic signature has the same effect as a handwritten one.";

export const CONSENT_TEXT =
  "I have read this document and agree to its terms. I agree to sign it electronically, and I understand that my electronic signature has the same effect as a handwritten one.";
