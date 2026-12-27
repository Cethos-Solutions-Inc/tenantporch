import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { getLiveAutopay } from "@/lib/rent-autopay";
import { localDate, nextDueDate } from "@/lib/rent-autopay-schedule";
import { RentCollectionPanel } from "./rent-collection-panel";

export default async function RentCollectionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: leaseId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: rpUser } = await supabase
    .from("rp_users")
    .select("id")
    .eq("auth_id", user!.id)
    .single();

  const { data: lease } = await supabase
    .from("rp_leases")
    .select(
      "id, property_id, start_date, end_date, monthly_rent, first_rent_due_date, rent_due_day, rp_properties!inner(landlord_id, address_line1, city)"
    )
    .eq("id", leaseId)
    .single();
  const property = lease?.rp_properties as unknown as
    | { landlord_id: string; address_line1: string; city: string }
    | undefined;
  if (!lease || !property || property.landlord_id !== rpUser?.id) notFound();

  const [{ data: leaseTenants }, { data: profile }, autopay] = await Promise.all([
    supabase
      .from("rp_lease_tenants")
      .select("user_id, is_primary_contact, rp_users!inner(first_name, last_name)")
      .eq("lease_id", leaseId)
      .order("is_primary_contact", { ascending: false }),
    supabase
      .from("rp_landlord_profiles")
      .select("stripe_connect_account_id")
      .eq("user_id", rpUser.id)
      .maybeSingle(),
    getLiveAutopay(supabase, leaseId),
  ]);

  const tenants = (leaseTenants ?? []).map((lt) => {
    const u = lt.rp_users as unknown as { first_name: string; last_name: string };
    return { id: lt.user_id as string, name: `${u.first_name} ${u.last_name}` };
  });

  // Suggest the first due day that hasn't passed yet.
  const today = localDate();
  const leaseFrom = lease.first_rent_due_date ?? lease.start_date;
  const defaultFirstDate = nextDueDate(
    leaseFrom > today ? leaseFrom : today,
    Math.min(lease.rent_due_day ?? 1, 28)
  );

  // Links use the address the landlord is on, so they always open this site.
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${host}`;

  return (
    <section className="space-y-6">
      <Breadcrumbs
        items={[
          { label: "Dashboard", href: "/admin/dashboard", icon: "dashboard" },
          { label: "Leases", href: "/admin/leases" },
          { label: property.address_line1, href: `/admin/leases/${leaseId}/document` },
          { label: "Rent collection" },
        ]}
      />
      <div>
        <h1 className="text-3xl font-headline font-extrabold text-primary tracking-tight">
          Rent collection
        </h1>
        <p className="text-sm text-on-surface-variant mt-1">
          {property.address_line1}, {property.city}
        </p>
      </div>
      <RentCollectionPanel
        leaseId={leaseId}
        monthlyRent={Number(lease.monthly_rent)}
        tenants={tenants}
        defaultFirstDate={defaultFirstDate}
        stripeConnected={Boolean(profile?.stripe_connect_account_id)}
        origin={origin}
        autopay={autopay}
      />
    </section>
  );
}
