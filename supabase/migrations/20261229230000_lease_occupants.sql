-- Adults who live in the unit but have no TenantPorch account. Their Stripe ID
-- check comes from the shared "Tenant ID Verification" link, which carries only
-- client_reference_id, so each occupant has the reference used in their link.

CREATE TABLE public.rp_lease_occupants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.rp_leases(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  id_check_reference text NOT NULL UNIQUE,
  id_check_status text NOT NULL DEFAULT 'none'
    CHECK (id_check_status IN ('none', 'processing', 'verified', 'failed')),
  stripe_session_id text,
  name_on_id text,
  id_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX rp_lease_occupants_lease_id_idx ON public.rp_lease_occupants (lease_id);

-- Landlords read their own. All writes go through the server, so a check
-- result can't be set from the browser.
ALTER TABLE public.rp_lease_occupants ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Landlord read own lease occupants"
  ON public.rp_lease_occupants FOR SELECT TO authenticated
  USING (lease_id IN (
    SELECT l.id FROM public.rp_leases l
    WHERE l.property_id IN (SELECT public.get_landlord_property_ids(auth.uid()))
  ));
