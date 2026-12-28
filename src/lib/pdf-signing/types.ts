export type SignerRole = "tenant" | "landlord";
export type FieldType = "signature" | "initials" | "date";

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
}

/** Vercel rejects request bodies over 4.5 MB. */
export const MAX_PDF_BYTES = 4 * 1024 * 1024;

export const CONSENT_TEXT =
  "I have read this document and agree to its terms. I agree to sign it electronically, and I understand that my electronic signature has the same effect as a handwritten one.";
