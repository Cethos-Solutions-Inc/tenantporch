-- Text messages to tenants through Twilio.
-- Every read and write goes through the server with the service role after an
-- ownership check, so RLS is on with no policies.

-- What a landlord wants texted. No row means everything is on; tenants are
-- still only texted once rp_users.notification_sms is on for them.
CREATE TABLE public.rp_text_settings (
  landlord_id UUID PRIMARY KEY REFERENCES public.rp_users(id) ON DELETE CASCADE,
  documents BOOLEAN NOT NULL DEFAULT true,
  rent BOOLEAN NOT NULL DEFAULT true,
  updates BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE public.rp_text_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  landlord_id UUID NOT NULL REFERENCES public.rp_users(id) ON DELETE CASCADE,
  tenant_id UUID REFERENCES public.rp_users(id) ON DELETE SET NULL,
  to_name TEXT NOT NULL,
  to_phone TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('documents', 'rent', 'updates', 'custom', 'test')),
  -- Private signing links are left out of the saved text
  body TEXT NOT NULL,
  -- 'sending' until Twilio answers, then Twilio's own status
  status TEXT NOT NULL DEFAULT 'sending',
  error TEXT,
  twilio_sid TEXT,
  -- Set for texts that must go out only once, such as one month's rent reminder
  dedupe_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_text_messages_landlord
  ON public.rp_text_messages (landlord_id, created_at DESC);

ALTER TABLE public.rp_text_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rp_text_messages ENABLE ROW LEVEL SECURITY;

-- Optional mobile number for a signer, who then also gets the link by text.
ALTER TABLE public.rp_pdf_signing_signers
  ADD COLUMN phone TEXT,
  ADD COLUMN text_error TEXT;
