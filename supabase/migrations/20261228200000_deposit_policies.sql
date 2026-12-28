-- Row level security was on for the three deposit tables with no policies, so
-- every deposit save was refused and every read came back empty. Landlords can
-- now read and save deposit records for leases on their own properties.
-- There is no delete policy on purpose: these are financial records.

CREATE POLICY "Landlord read own deposits" ON public.rp_security_deposits
  FOR SELECT TO authenticated
  USING (lease_id IN (
    SELECT l.id FROM public.rp_leases l
    WHERE l.property_id IN (SELECT public.get_landlord_property_ids(auth.uid()))
  ));

CREATE POLICY "Landlord insert own deposits" ON public.rp_security_deposits
  FOR INSERT TO authenticated
  WITH CHECK (lease_id IN (
    SELECT l.id FROM public.rp_leases l
    WHERE l.property_id IN (SELECT public.get_landlord_property_ids(auth.uid()))
  ));

CREATE POLICY "Landlord update own deposits" ON public.rp_security_deposits
  FOR UPDATE TO authenticated
  USING (lease_id IN (
    SELECT l.id FROM public.rp_leases l
    WHERE l.property_id IN (SELECT public.get_landlord_property_ids(auth.uid()))
  ))
  WITH CHECK (lease_id IN (
    SELECT l.id FROM public.rp_leases l
    WHERE l.property_id IN (SELECT public.get_landlord_property_ids(auth.uid()))
  ));

-- The deposit subqueries below run under the deposit policies above, so they
-- only ever see the landlord's own deposits.
CREATE POLICY "Landlord read own deposit returns" ON public.rp_deposit_returns
  FOR SELECT TO authenticated
  USING (deposit_id IN (SELECT d.id FROM public.rp_security_deposits d));

CREATE POLICY "Landlord insert own deposit returns" ON public.rp_deposit_returns
  FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.rp_security_deposits d
    WHERE d.id = deposit_id AND d.lease_id = rp_deposit_returns.lease_id
  ));

CREATE POLICY "Landlord read own deposit deductions" ON public.rp_deposit_deductions
  FOR SELECT TO authenticated
  USING (deposit_id IN (SELECT d.id FROM public.rp_security_deposits d));

CREATE POLICY "Landlord insert own deposit deductions" ON public.rp_deposit_deductions
  FOR INSERT TO authenticated
  WITH CHECK (deposit_id IN (SELECT d.id FROM public.rp_security_deposits d));
