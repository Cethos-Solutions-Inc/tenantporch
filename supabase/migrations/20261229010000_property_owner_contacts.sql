-- Owners were stored only as a link to a TenantPorch account, but the row
-- policies on rp_users hide other people's accounts, so a co-owner could never
-- be found by email or shown. Owners now carry their own contact details and
-- need no account: they sign by emailed link.
-- rp_property_owners had no rows when this was written; the backfill is a
-- safeguard for any added since.

ALTER TABLE public.rp_property_owners
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN first_name text,
  ADD COLUMN last_name text,
  ADD COLUMN email text,
  ADD COLUMN phone text;

UPDATE public.rp_property_owners o
SET first_name = u.first_name, last_name = u.last_name,
    email = lower(u.email), phone = u.phone
FROM public.rp_users u
WHERE u.id = o.user_id;

ALTER TABLE public.rp_property_owners
  ALTER COLUMN first_name SET NOT NULL,
  ALTER COLUMN last_name SET NOT NULL,
  ALTER COLUMN email SET NOT NULL;

CREATE UNIQUE INDEX rp_property_owners_property_email_key
  ON public.rp_property_owners (property_id, lower(email));
