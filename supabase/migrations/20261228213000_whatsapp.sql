-- WhatsApp next to texts, on the same number, plus maintenance requests that
-- current tenants send in by WhatsApp.

ALTER TABLE public.rp_text_messages
  ADD COLUMN channel TEXT NOT NULL DEFAULT 'sms' CHECK (channel IN ('sms', 'whatsapp'));
ALTER TABLE public.rp_text_replies
  ADD COLUMN channel TEXT NOT NULL DEFAULT 'sms' CHECK (channel IN ('sms', 'whatsapp'));

-- WhatsApp only opens a 24-hour window for free writing after someone writes
-- in, so the last message from a number is looked up before each send.
CREATE INDEX idx_text_replies_phone
  ON public.rp_text_replies (from_phone, channel, created_at DESC);

ALTER TABLE public.rp_users
  ADD COLUMN notification_whatsapp BOOLEAN NOT NULL DEFAULT false,
  -- Set when they reply STOP on that channel and cleared by START. While one is
  -- set, a landlord can't turn that channel back on for them.
  ADD COLUMN sms_stopped_at TIMESTAMPTZ,
  ADD COLUMN whatsapp_stopped_at TIMESTAMPTZ;

-- People who had already replied STOP before replies were saved.
UPDATE public.rp_users u
SET sms_stopped_at = m.created_at, notification_sms = false
FROM (
  SELECT tenant_id, to_phone, max(created_at) AS created_at
  FROM public.rp_text_messages
  WHERE error LIKE 'They replied STOP%'
  GROUP BY tenant_id, to_phone
) m
WHERE u.role = 'tenant'
  AND (
    u.id = m.tenant_id
    OR right(regexp_replace(coalesce(u.phone, ''), '\D', '', 'g'), 10) = right(m.to_phone, 10)
  );

-- Where a tenant is in reporting something that needs fixing. Only the server
-- reads or writes it, so RLS is on with no policies.
CREATE TABLE public.rp_repair_chats (
  tenant_id UUID PRIMARY KEY REFERENCES public.rp_users(id) ON DELETE CASCADE,
  -- 'offer': told they can reply REPAIR; 'describe': asked what is wrong;
  -- 'urgency': logged, and asked how urgent it is
  step TEXT NOT NULL CHECK (step IN ('offer', 'describe', 'urgency')),
  -- Their latest message, logged if they answer REPAIR to an offer
  draft TEXT NOT NULL DEFAULT '',
  request_id UUID REFERENCES public.rp_maintenance_requests(id) ON DELETE CASCADE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.rp_repair_chats ENABLE ROW LEVEL SECURITY;
