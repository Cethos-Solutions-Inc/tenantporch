-- Replies need to point at the message they answer. The app already reads and
-- writes this column, but it was never created, so no message could load.
ALTER TABLE public.rp_messages
  ADD COLUMN IF NOT EXISTS parent_message_id uuid
  REFERENCES public.rp_messages(id);

CREATE INDEX IF NOT EXISTS rp_messages_parent_message_id_idx
  ON public.rp_messages (parent_message_id);

-- Private store for ID photos. It has no storage policies on purpose: only the
-- server can read or write it, after checking who is asking.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'rp-id-documents', 'rp-id-documents', false, 10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;
