-- Automatic monthly rent collection through Stripe.
-- One row per set of payment links. The tenant opens /pay/<token>/bank or
-- /pay/<token>/card, authorizes the payment, and Stripe collects rent monthly.
CREATE TABLE IF NOT EXISTS public.rp_rent_autopay (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id UUID NOT NULL REFERENCES public.rp_leases(id),
  tenant_id UUID NOT NULL REFERENCES public.rp_users(id),
  token TEXT NOT NULL UNIQUE,
  rent_amount NUMERIC(10,2) NOT NULL CHECK (rent_amount > 0),
  currency_code TEXT NOT NULL DEFAULT 'CAD' CHECK (currency_code = 'CAD'),
  -- Card payments (debit and credit) stay off until the landlord turns them on.
  card_enabled BOOLEAN NOT NULL DEFAULT false,
  card_fee_percent NUMERIC(5,2) NOT NULL DEFAULT 4.00
    CHECK (card_fee_percent > 0 AND card_fee_percent <= 10),
  due_day SMALLINT NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  first_due_date DATE NOT NULL,
  end_date DATE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verifying', 'activating', 'active', 'past_due', 'ended')),
  method TEXT CHECK (method IN ('bank', 'card')),
  stripe_customer_id TEXT,
  stripe_checkout_session_id TEXT,
  stripe_subscription_id TEXT UNIQUE,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A lease can only have one live setup, so rent is never collected twice.
CREATE UNIQUE INDEX IF NOT EXISTS rp_rent_autopay_one_live_per_lease
  ON public.rp_rent_autopay (lease_id) WHERE status <> 'ended';

-- Writes go through the server (service role) after an ownership check.
ALTER TABLE public.rp_rent_autopay ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Landlord read own rent autopay" ON public.rp_rent_autopay
  FOR SELECT TO authenticated
  USING (lease_id IN (
    SELECT l.id FROM public.rp_leases l
    WHERE l.property_id IN (SELECT get_landlord_property_ids(auth.uid()))
  ));

CREATE POLICY "Tenant read own rent autopay" ON public.rp_rent_autopay
  FOR SELECT TO authenticated
  USING (lease_id IN (SELECT get_tenant_lease_ids(auth.uid())));

-- Lets the webhook record each Stripe invoice exactly once.
ALTER TABLE public.rp_payments ADD COLUMN IF NOT EXISTS stripe_invoice_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS rp_payments_stripe_invoice_id_key
  ON public.rp_payments (stripe_invoice_id);
