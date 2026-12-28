-- Electronic signing of finished PDFs (upload, sign by emailed link, signed copy).
-- Every read and write goes through the server with the service role after an
-- ownership or link check, so RLS is on with no policies: signed-in users
-- cannot read signing links, signatures or IP addresses directly.

CREATE TABLE public.rp_pdf_signing_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  landlord_id UUID NOT NULL REFERENCES public.rp_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'completed', 'cancelled')),
  -- Address the app was opened at when the request was made; links use it.
  app_origin TEXT NOT NULL,
  original_path TEXT NOT NULL,
  original_sha256 TEXT NOT NULL,
  signed_path TEXT,
  signed_sha256 TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_pdf_signing_requests_landlord
  ON public.rp_pdf_signing_requests (landlord_id, created_at DESC);

CREATE TABLE public.rp_pdf_signing_signers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.rp_pdf_signing_requests(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('tenant', 'landlord')),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  signing_order INTEGER NOT NULL,
  -- [{type, page, x, y, w, h}]: page from 0, the rest as fractions from top left
  fields JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'invited', 'signed')),
  -- SHA-256 of the link's secret; the secret itself is only in the email
  token_hash TEXT UNIQUE,
  invited_at TIMESTAMPTZ,
  viewed_at TIMESTAMPTZ,
  signed_at TIMESTAMPTZ,
  signed_name TEXT,
  signature_image TEXT,
  initials_image TEXT,
  ip_address TEXT,
  user_agent TEXT,
  email_error TEXT,
  UNIQUE (request_id, signing_order)
);

CREATE TABLE public.rp_pdf_signing_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES public.rp_pdf_signing_requests(id) ON DELETE CASCADE,
  signer_id UUID REFERENCES public.rp_pdf_signing_signers(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_pdf_signing_events_request
  ON public.rp_pdf_signing_events (request_id, id);

ALTER TABLE public.rp_pdf_signing_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rp_pdf_signing_signers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rp_pdf_signing_events ENABLE ROW LEVEL SECURITY;

-- Private bucket with no storage policies: only the server can read it.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('rp-signed-pdfs', 'rp-signed-pdfs', false, 10485760, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;
