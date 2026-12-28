-- Uploads on the Documents page went to a bucket that never existed. This one
-- is private and has no storage policies on purpose: only the server can read
-- or write it, after checking who is asking.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('rp-property-documents', 'rp-property-documents', false, 10485760)
ON CONFLICT (id) DO NOTHING;

-- Tenants could read any visible document on a property they ever rented, so a
-- past or later tenant could see another tenant's papers. A document tied to a
-- lease is now only for that lease's tenants.
DROP POLICY IF EXISTS "Read own documents" ON public.rp_documents;
CREATE POLICY "Read own documents" ON public.rp_documents
  FOR SELECT
  USING (
    uploaded_by IN (SELECT u.id FROM public.rp_users u WHERE u.auth_id = auth.uid())
    OR property_id IN (SELECT public.get_landlord_property_ids(auth.uid()))
    OR (
      visible_to_tenant = true
      AND (
        lease_id IN (SELECT public.get_tenant_lease_ids(auth.uid()))
        OR (
          lease_id IS NULL
          AND property_id IN (
            SELECT l.property_id FROM public.rp_leases l
            WHERE l.id IN (SELECT public.get_tenant_lease_ids(auth.uid()))
          )
        )
      )
    )
  );
