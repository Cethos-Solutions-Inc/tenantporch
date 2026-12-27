"use server";

import { randomBytes } from "crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getLiveAutopay,
  hasOtherSubscription,
  stopAutopayForLease,
} from "@/lib/rent-autopay";
import { localDate } from "@/lib/rent-autopay-schedule";

type Result = { success: true } | { success: false; error: string };

async function getOwnedLease(leaseId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { data: rpUser } = await supabase
    .from("rp_users")
    .select("id")
    .eq("auth_id", user.id)
    .single();
  if (!rpUser) throw new Error("User profile not found");

  const { data: lease } = await supabase
    .from("rp_leases")
    .select(
      "id, status, monthly_rent, currency_code, end_date, rp_properties!inner(landlord_id)"
    )
    .eq("id", leaseId)
    .single();
  const property = lease?.rp_properties as unknown as
    | { landlord_id: string }
    | undefined;
  if (!lease || property?.landlord_id !== rpUser.id) {
    throw new Error("Lease not found");
  }
  return { lease, landlordId: rpUser.id as string };
}

async function run(leaseId: string, action: () => Promise<void>): Promise<Result> {
  try {
    await action();
    revalidatePath(`/admin/leases/${leaseId}/rent-collection`);
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "An unexpected error occurred",
    };
  }
}

function parseCardSettings(enabled: boolean, percent: number) {
  if (enabled && !(percent > 0 && percent <= 10)) {
    throw new Error("The administrative fee must be more than 0% and at most 10%.");
  }
  return enabled
    ? { card_enabled: true, card_fee_percent: percent }
    : { card_enabled: false };
}

export async function createRentAutopay(
  leaseId: string,
  input: {
    tenantId: string;
    firstDueDate: string;
    cardEnabled: boolean;
    cardFeePercent: number;
  }
): Promise<Result> {
  return run(leaseId, async () => {
    const { lease, landlordId } = await getOwnedLease(leaseId);
    if (lease.status !== "active" && lease.status !== "draft") {
      throw new Error("This lease has ended.");
    }
    if (lease.currency_code !== "CAD") {
      throw new Error("Automatic collection is only available for rent in CAD.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.firstDueDate)) {
      throw new Error("Choose the first collection date.");
    }
    if (input.firstDueDate < localDate()) {
      throw new Error("The first collection date can't be in the past.");
    }
    if (lease.end_date && input.firstDueDate >= lease.end_date) {
      throw new Error("The first collection date is after the lease ends.");
    }
    const dueDay = Number(input.firstDueDate.slice(8));
    if (dueDay > 28) {
      throw new Error("Choose a day from 1 to 28, so it exists in every month.");
    }

    const admin = createAdminClient();
    const { data: link } = await admin
      .from("rp_lease_tenants")
      .select("rp_users!inner(id, email)")
      .eq("lease_id", leaseId)
      .eq("user_id", input.tenantId)
      .maybeSingle();
    const tenant = link?.rp_users as unknown as
      | { id: string; email: string }
      | undefined;
    if (!tenant) throw new Error("Choose a tenant on this lease.");

    const { data: profile } = await admin
      .from("rp_landlord_profiles")
      .select("stripe_connect_account_id")
      .eq("user_id", landlordId)
      .maybeSingle();
    if (!profile?.stripe_connect_account_id) {
      throw new Error("Connect your Stripe account in Settings first.");
    }
    if (await getLiveAutopay(admin, leaseId)) {
      throw new Error("Rent collection is already set up for this lease.");
    }
    if (await hasOtherSubscription(tenant.email)) {
      throw new Error(
        "This tenant already has a subscription in Stripe. Cancel it there first, so rent isn't collected twice."
      );
    }

    const { error } = await admin.from("rp_rent_autopay").insert({
      lease_id: leaseId,
      tenant_id: tenant.id,
      token: randomBytes(32).toString("hex"),
      rent_amount: lease.monthly_rent,
      due_day: dueDay,
      first_due_date: input.firstDueDate,
      end_date: lease.end_date,
      ...parseCardSettings(input.cardEnabled, input.cardFeePercent),
    });
    if (error) throw new Error(error.message);
  });
}

export async function updateCardPayments(
  leaseId: string,
  enabled: boolean,
  percent: number
): Promise<Result> {
  return run(leaseId, async () => {
    await getOwnedLease(leaseId);
    const settings = parseCardSettings(enabled, percent);
    // Only before the tenant opens a payment page, so the fee can't change
    // after they have seen it.
    const { data, error } = await createAdminClient()
      .from("rp_rent_autopay")
      .update({ ...settings, updated_at: new Date().toISOString() })
      .eq("lease_id", leaseId)
      .eq("status", "pending")
      .is("stripe_checkout_session_id", null)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) {
      throw new Error(
        "Your tenant has already opened a payment page. Stop collection and create new links to change this."
      );
    }
  });
}

export async function stopRentAutopay(leaseId: string): Promise<Result> {
  return run(leaseId, async () => {
    await getOwnedLease(leaseId);
    await stopAutopayForLease(createAdminClient(), leaseId);
  });
}
