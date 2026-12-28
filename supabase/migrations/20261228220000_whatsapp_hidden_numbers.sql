-- WhatsApp lets people hide their phone number from businesses. Their messages
-- then carry an ID instead, such as CA.1168518182450746, which is the same each
-- time for our number.
ALTER TABLE public.rp_users
  ADD COLUMN whatsapp_id TEXT;
CREATE INDEX idx_users_whatsapp_id
  ON public.rp_users (whatsapp_id) WHERE whatsapp_id IS NOT NULL;

-- The name they chose on WhatsApp, to help the landlord recognize them.
ALTER TABLE public.rp_text_replies
  ADD COLUMN profile_name TEXT;
