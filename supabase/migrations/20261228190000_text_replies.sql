-- Texts people send to the portal's number. Only the server reads or writes
-- them, after an ownership check, so RLS is on with no policies.
CREATE TABLE public.rp_text_replies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  landlord_id UUID NOT NULL REFERENCES public.rp_users(id) ON DELETE CASCADE,
  tenant_id UUID REFERENCES public.rp_users(id) ON DELETE SET NULL,
  -- NULL when the number isn't one the landlord has texted
  from_name TEXT,
  from_phone TEXT NOT NULL,
  body TEXT NOT NULL,
  -- Pictures are attached to the landlord's email, not kept here
  pictures INTEGER NOT NULL DEFAULT 0,
  -- Twilio may deliver the same text twice
  twilio_sid TEXT NOT NULL UNIQUE,
  email_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_text_replies_landlord
  ON public.rp_text_replies (landlord_id, created_at DESC);

ALTER TABLE public.rp_text_replies ENABLE ROW LEVEL SECURITY;
