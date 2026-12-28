-- Online move-in inspection: filled in one item at a time with photos, then
-- signed through the PDF signing tables.
-- Every read and write goes through the server with the service role after an
-- ownership check, so RLS is on with no policies.

ALTER TABLE public.rp_inspections
  -- Rooms, items, conditions, notes, photo ids and keys; see src/lib/inspections/types.ts
  ADD COLUMN data JSONB,
  ADD COLUMN signing_request_id UUID REFERENCES public.rp_pdf_signing_requests(id) ON DELETE SET NULL,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE UNIQUE INDEX idx_inspections_one_move_in
  ON public.rp_inspections (lease_id) WHERE inspection_type = 'move_in';

ALTER TABLE public.rp_inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rp_inspection_items ENABLE ROW LEVEL SECURITY;

-- The tenant's own answer on an inspection report: null when none was asked for.
ALTER TABLE public.rp_pdf_signing_signers
  ADD COLUMN report_agreed BOOLEAN,
  ADD COLUMN report_reasons TEXT;

-- Private bucket with no storage policies: only the server can read it.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('rp-inspection-photos', 'rp-inspection-photos', false, 3145728, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;
