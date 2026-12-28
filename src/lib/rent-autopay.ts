import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatCurrency } from "@/lib/currency";
import { stripe } from "@/lib/stripe";
import {
  applicationFeePercent,
  collectionDates,
  localDate,
  monthOf,
  rentAmounts,
  type RentMethod,
} from "@/lib/rent-autopay-schedule";

export interface RentAutopay {
  id: string;
  lease_id: string;
  tenant_id: string;
  token: string;
  rent_amount: number;
  currency_code: string;
  card_enabled: boolean;
  card_fee_percent: number;
  due_day: number;
  first_due_date: string;
  end_date: string | null;
  status: "pending" | "verifying" | "activating" | "active" | "past_due" | "ended";
  method: RentMethod | null;
  stripe_customer_id: string | null;
  stripe_checkout_session_id: string | null;
  stripe_subscription_id: string | null;
  last_error: string | null;
  updated_at: string;
}

/** An activation that has not finished after this long is treated as crashed. */
const ACTIVATION_TIMEOUT_MS = 5 * 60 * 1000;

function unix(date: string, hourUtc: number): number {
  return Date.parse(`${date}T${String(hourUtc).padStart(2, "0")}:00:00Z`) / 1000;
}

async function updateAutopay(
  admin: SupabaseClient,
  id: string,
  values: Partial<RentAutopay>
) {
  const { error } = await admin
    .from("rp_rent_autopay")
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`Could not update rent collection: ${error.message}`);
}

export async function getAutopayByToken(
  admin: SupabaseClient,
  token: string
): Promise<RentAutopay | null> {
  const { data, error } = await admin
    .from("rp_rent_autopay")
    .select("*")
    .eq("token", token)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as RentAutopay | null;
}

/** The current setup for a lease, or null when there is none. */
export async function getLiveAutopay(
  client: SupabaseClient,
  leaseId: string
): Promise<RentAutopay | null> {
  const { data, error } = await client
    .from("rp_rent_autopay")
    .select("*")
    .eq("lease_id", leaseId)
    .neq("status", "ended")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as RentAutopay | null;
}

export async function getLeaseContext(admin: SupabaseClient, leaseId: string) {
  const { data: lease, error } = await admin
    .from("rp_leases")
    .select("id, status, rp_properties!inner(landlord_id, address_line1, city)")
    .eq("id", leaseId)
    .single();
  if (error || !lease) throw new Error("Lease not found");
  const property = lease.rp_properties as unknown as {
    landlord_id: string;
    address_line1: string;
    city: string;
  };
  const [{ data: profile }, { data: landlord }] = await Promise.all([
    admin
      .from("rp_landlord_profiles")
      .select("stripe_connect_account_id")
      .eq("user_id", property.landlord_id)
      .maybeSingle(),
    admin
      .from("rp_users")
      .select("first_name, last_name")
      .eq("id", property.landlord_id)
      .maybeSingle(),
  ]);
  return {
    leaseStatus: lease.status as string,
    landlordId: property.landlord_id,
    landlordName: landlord
      ? `${landlord.first_name} ${landlord.last_name}`.trim()
      : "your landlord",
    address: `${property.address_line1}, ${property.city}`,
    connectAccountId: (profile?.stripe_connect_account_id ?? null) as string | null,
  };
}

/** Collection dates, leaving out a month whose rent is already recorded. */
export async function getCollectionPlan(
  admin: SupabaseClient,
  autopay: RentAutopay
) {
  const dates = collectionDates(
    autopay.first_due_date,
    autopay.due_day,
    localDate()
  );
  if (!dates.dueNow) return dates;

  const { data, error } = await admin
    .from("rp_payments")
    .select("id")
    .eq("lease_id", autopay.lease_id)
    .eq("payment_type", "rent")
    .eq("payment_for_month", monthOf(dates.dueNow))
    .in("status", ["pending", "confirmed"])
    .limit(1);
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0 ? { ...dates, dueNow: null } : dates;
}

/**
 * True when this email already has a running subscription in Stripe that was
 * not created here, which would mean collecting the same rent twice.
 */
export async function hasOtherSubscription(email: string): Promise<boolean> {
  const customers = await stripe.customers.list({ email, limit: 100 });
  for (const customer of customers.data) {
    const subscriptions = await stripe.subscriptions.list({
      customer: customer.id,
      status: "all",
      limit: 100,
    });
    if (
      subscriptions.data.some(
        (s) => s.status !== "canceled" && s.status !== "incomplete_expired"
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Opens Stripe Checkout in setup mode. Stripe does not support Canadian bank
 * debit in Checkout's subscription mode, so Checkout saves the bank account or
 * card and `activateFromSession` then starts the subscription.
 */
export async function createSetupSession(
  admin: SupabaseClient,
  autopay: RentAutopay,
  method: RentMethod,
  origin: string
): Promise<string> {
  const { data: tenant } = await admin
    .from("rp_users")
    .select("first_name, last_name, email")
    .eq("id", autopay.tenant_id)
    .single();
  if (!tenant) throw new Error("Tenant not found");

  let customerId = autopay.stripe_customer_id;
  if (!customerId) {
    const customer = await stripe.customers.create(
      {
        name: `${tenant.first_name} ${tenant.last_name}`.trim(),
        email: tenant.email,
        metadata: { type: "rent_autopay", autopay_id: autopay.id },
      },
      { idempotencyKey: `rent-autopay-customer-${autopay.id}` }
    );
    customerId = customer.id;
  }

  // Only the latest checkout page may finish the setup.
  if (autopay.stripe_checkout_session_id) {
    const previous = await stripe.checkout.sessions.retrieve(
      autopay.stripe_checkout_session_id
    );
    if (previous.status === "open") {
      await stripe.checkout.sessions.expire(previous.id);
    }
  }

  const { totalCents } = rentAmounts(
    Number(autopay.rent_amount),
    method,
    Number(autopay.card_fee_percent)
  );
  const total = `${formatCurrency(totalCents / 100)} CAD`;
  const metadata = {
    type: "rent_autopay",
    autopay_id: autopay.id,
    method,
  };
  const link = `${origin}/pay/${autopay.token}/${method}`;

  const session = await stripe.checkout.sessions.create({
    mode: "setup",
    customer: customerId,
    payment_method_types: [method === "bank" ? "acss_debit" : "card"],
    ...(method === "bank" && {
      payment_method_options: {
        acss_debit: {
          currency: "cad",
          mandate_options: {
            // Stripe writes the schedule wording itself when default_for is set
            // and rejects payment_schedule and interval_description.
            default_for: ["invoice", "subscription"],
            transaction_type: "personal",
          },
        },
      },
    }),
    custom_text: {
      submit: {
        message:
          method === "bank"
            ? `${total} is collected each month. No fee.`
            : `${total} is collected each month, including the ${Number(autopay.card_fee_percent)}% administrative fee for paying by card.`,
      },
    },
    metadata,
    setup_intent_data: { metadata },
    success_url: `${link}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: link,
  });

  await updateAutopay(admin, autopay.id, {
    stripe_customer_id: customerId,
    stripe_checkout_session_id: session.id,
  });
  return session.url!;
}

/**
 * Starts the monthly subscription once Checkout has saved the payment method.
 * Safe to call from both the return page and the webhook: only the caller that
 * moves the row to `activating` creates the subscription.
 */
export async function activateFromSession(
  admin: SupabaseClient,
  sessionId: string
): Promise<void> {
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["setup_intent"],
  });
  const autopayId = session.metadata?.autopay_id;
  if (session.metadata?.type !== "rent_autopay" || !autopayId) return;
  if (session.status !== "complete") return;

  const { data } = await admin
    .from("rp_rent_autopay")
    .select("*")
    .eq("id", autopayId)
    .maybeSingle();
  const autopay = data as RentAutopay | null;
  if (!autopay || autopay.stripe_checkout_session_id !== session.id) return;

  const method = session.metadata.method as RentMethod;
  const setupIntent = session.setup_intent as Stripe.SetupIntent | null;
  if (!setupIntent) return;
  if (setupIntent.status !== "succeeded") {
    // Bank account waiting for micro-deposit verification (1 to 2 days).
    if (autopay.status === "pending" && setupIntent.status === "requires_action") {
      await updateAutopay(admin, autopay.id, { status: "verifying", method });
    }
    return;
  }

  const stale = new Date(Date.now() - ACTIVATION_TIMEOUT_MS).toISOString();
  const { data: claimed, error: claimError } = await admin
    .from("rp_rent_autopay")
    .update({
      status: "activating",
      method,
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", autopay.id)
    .or(
      `status.in.(pending,verifying),and(status.eq.activating,updated_at.lt.${stale})`
    )
    .select("id");
  if (claimError) throw new Error(claimError.message);
  if (!claimed || claimed.length === 0) return;

  let subscription: Stripe.Subscription;
  try {
    subscription = await createSubscription(
      admin,
      autopay,
      method,
      setupIntent.payment_method as string,
      session.id
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error(`Rent collection setup failed for ${autopay.id}: ${message}`);
    await updateAutopay(admin, autopay.id, {
      status: "pending",
      method: null,
      stripe_checkout_session_id: null,
      last_error: message,
    });
    await notifyLandlord(
      admin,
      autopay,
      "Rent Collection Not Started",
      `Automatic rent collection could not be started: ${message}`
    );
    return;
  }
  // Outside the try: if this save fails the row stays `activating`, and a retry
  // gets the same subscription back through the idempotency key.
  await updateAutopay(admin, autopay.id, {
    status: "active",
    stripe_subscription_id: subscription.id,
  });
}

async function createSubscription(
  admin: SupabaseClient,
  autopay: RentAutopay,
  method: RentMethod,
  paymentMethodId: string,
  sessionId: string
): Promise<Stripe.Subscription> {
  const context = await getLeaseContext(admin, autopay.lease_id);
  if (!context.connectAccountId) {
    throw new Error("The landlord's Stripe account is not connected.");
  }
  const { dueNow, next } = await getCollectionPlan(admin, autopay);
  const now = Math.floor(Date.now() / 1000);
  // Stripe stops the subscription at the start of the lease's last day.
  const cancelAt = autopay.end_date ? unix(autopay.end_date, 0) : undefined;
  if (cancelAt && (cancelAt <= now || (!dueNow && autopay.end_date! <= next))) {
    throw new Error("The lease ends before the next rent payment.");
  }

  const cardFeePercent = Number(autopay.card_fee_percent);
  const { rentCents, feeCents } = rentAmounts(
    Number(autopay.rent_amount),
    method,
    cardFeePercent
  );
  const parts = [{ name: `Rent for ${context.address}`, cents: rentCents, key: "rent" }];
  if (feeCents > 0) {
    parts.push({
      name: `Administrative fee for paying by card (${cardFeePercent}%)`,
      cents: feeCents,
      key: `fee-${cardFeePercent}`,
    });
  }
  const priced = await Promise.all(
    parts.map(async (part) => ({
      currency: "cad",
      unit_amount: part.cents,
      product: (
        await stripe.products.create(
          { name: part.name },
          { idempotencyKey: `rent-autopay-product-${autopay.id}-${part.key}` }
        )
      ).id,
    }))
  );

  // Rent due today starts the monthly cycle now. Otherwise the cycle starts on
  // the next due date, and rent that is already due is billed once up front.
  const startNow = dueNow === localDate();
  const anchor = unix(next, 12);
  const oneMonthOut = new Date(now * 1000);
  oneMonthOut.setUTCMonth(oneMonthOut.getUTCMonth() + 1);
  const timing: Partial<Stripe.SubscriptionCreateParams> = startNow
    ? {}
    : !dueNow && anchor * 1000 < oneMonthOut.getTime() - 60 * 60 * 1000
      ? { billing_cycle_anchor: anchor }
      : // Stripe only allows an anchor within one billing period, and with an
        // anchor it holds add_invoice_items back until the first cycle. A trial
        // bills them today.
        { trial_end: anchor };

  const subscription = await stripe.subscriptions.create(
    {
      customer: autopay.stripe_customer_id!,
      default_payment_method: paymentMethodId,
      collection_method: "charge_automatically",
      items: priced.map((price_data) => ({
        price_data: { ...price_data, recurring: { interval: "month" } },
      })),
      ...(dueNow &&
        !startNow && {
          add_invoice_items: priced.map((price_data) => ({ price_data })),
        }),
      ...timing,
      ...(cancelAt && { cancel_at: cancelAt }),
      proration_behavior: "none",
      off_session: true,
      payment_settings: {
        payment_method_types: [method === "bank" ? "acss_debit" : "card"],
      },
      application_fee_percent: applicationFeePercent(rentCents, feeCents),
      transfer_data: { destination: context.connectAccountId },
      metadata: {
        type: "rent_autopay",
        autopay_id: autopay.id,
        first_payment_due_date: dueNow ?? next,
      },
    },
    { idempotencyKey: `rent-autopay-subscription-${sessionId}` }
  );

  if (method === "card" && subscription.status === "incomplete") {
    await stripe.subscriptions.cancel(subscription.id);
    throw new Error("The card was declined.");
  }
  return subscription;
}

/**
 * Moves the date collection stops. Null means no end date. A date that has
 * already arrived stops collection now.
 */
export async function setAutopayEndDate(
  admin: SupabaseClient,
  leaseId: string,
  endDate: string | null
): Promise<void> {
  if (endDate && endDate <= localDate()) {
    return stopAutopayForLease(admin, leaseId);
  }
  const autopay = await getLiveAutopay(admin, leaseId);
  if (!autopay) return;
  assertNotActivating(autopay);
  if (autopay.stripe_subscription_id) {
    await stripe.subscriptions.update(autopay.stripe_subscription_id, {
      cancel_at: endDate ? unix(endDate, 0) : "",
      proration_behavior: "none",
    });
  }
  await updateAutopay(admin, autopay.id, { end_date: endDate });
}

/**
 * Stops collection now. Throws if Stripe refuses, so callers don't end a lease
 * while rent is still being collected.
 */
export async function stopAutopayForLease(
  admin: SupabaseClient,
  leaseId: string
): Promise<void> {
  const autopay = await getLiveAutopay(admin, leaseId);
  if (!autopay) return;
  assertNotActivating(autopay);

  if (autopay.stripe_subscription_id) {
    const current = await stripe.subscriptions.retrieve(
      autopay.stripe_subscription_id
    );
    if (current.status !== "canceled") {
      await stripe.subscriptions.cancel(current.id);
    }
  } else if (autopay.stripe_checkout_session_id) {
    const session = await stripe.checkout.sessions.retrieve(
      autopay.stripe_checkout_session_id
    );
    if (session.status === "open") {
      await stripe.checkout.sessions.expire(session.id);
    }
  }
  await updateAutopay(admin, autopay.id, { status: "ended" });
}

function assertNotActivating(autopay: RentAutopay) {
  if (autopay.status === "activating") {
    throw new Error(
      "Rent collection is being set up right now. Try again in a minute."
    );
  }
}

// ─── Webhook handlers ───────────────────────────────────────────────

async function autopayForInvoice(
  admin: SupabaseClient,
  invoice: Stripe.Invoice
): Promise<RentAutopay | null> {
  const metadata = invoice.parent?.subscription_details?.metadata;
  if (metadata?.type !== "rent_autopay" || !metadata.autopay_id) return null;
  const { data, error } = await admin
    .from("rp_rent_autopay")
    .select("*")
    .eq("id", metadata.autopay_id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as RentAutopay | null;
}

/** Records a collected rent payment. Returns false for unrelated invoices. */
export async function recordRentInvoicePaid(
  admin: SupabaseClient,
  invoice: Stripe.Invoice
): Promise<boolean> {
  const autopay = await autopayForInvoice(admin, invoice);
  if (!autopay) return false;
  if (invoice.amount_paid === 0) return true;

  const method = autopay.method ?? "bank";
  const { rentCents, feeCents } = rentAmounts(
    Number(autopay.rent_amount),
    method,
    Number(autopay.card_fee_percent)
  );
  const dueDate =
    invoice.billing_reason === "subscription_create"
      ? invoice.parent!.subscription_details!.metadata!.first_payment_due_date
      : localDate(new Date(invoice.lines.data[0].period.start * 1000));

  const { error } = await admin.from("rp_payments").insert({
    lease_id: autopay.lease_id,
    tenant_id: autopay.tenant_id,
    amount: rentCents / 100,
    surcharge_percent: feeCents > 0 ? autopay.card_fee_percent : 0,
    surcharge_amount: feeCents / 100,
    total_charged: invoice.amount_paid / 100,
    currency_code: autopay.currency_code,
    payment_method: method === "bank" ? "pad" : await cardPaymentMethod(autopay),
    payment_type: "rent",
    paid_date: localDate(),
    payment_for_month: monthOf(dueDate),
    status: "confirmed",
    confirmed_at: new Date().toISOString(),
    stripe_invoice_id: invoice.id,
    notes: "Collected automatically through Stripe",
  });
  if (error) {
    if (error.code === "23505") return true; // already recorded
    throw new Error(`Could not record rent payment: ${error.message}`);
  }

  await admin
    .from("rp_rent_schedule")
    .update({ amount_paid: rentCents / 100, status: "paid" })
    .eq("lease_id", autopay.lease_id)
    .eq("due_date", dueDate);
  if (autopay.status === "past_due") {
    await updateAutopay(admin, autopay.id, { status: "active", last_error: null });
  }

  const paid = formatCurrency(invoice.amount_paid / 100);
  await notify(admin, autopay.tenant_id, "Rent Payment Received", `Your rent payment of ${paid} was collected.`, "/tenant/payments", "payment_received");
  await notifyLandlord(admin, autopay, "Rent Collected", `A rent payment of ${paid} was collected automatically.`, "payment_received");
  return true;
}

async function cardPaymentMethod(autopay: RentAutopay): Promise<string> {
  try {
    const subscription = await stripe.subscriptions.retrieve(
      autopay.stripe_subscription_id!,
      { expand: ["default_payment_method"] }
    );
    const pm = subscription.default_payment_method as Stripe.PaymentMethod | null;
    return pm?.card?.funding === "debit" ? "debit_card" : "credit_card";
  } catch {
    return "credit_card";
  }
}

export async function recordRentInvoiceFailed(
  admin: SupabaseClient,
  invoice: Stripe.Invoice
): Promise<boolean> {
  const autopay = await autopayForInvoice(admin, invoice);
  if (!autopay) return false;
  if (autopay.status !== "active" && autopay.status !== "past_due") return true;

  const amount = formatCurrency(invoice.amount_due / 100);
  await updateAutopay(admin, autopay.id, {
    status: "past_due",
    last_error: `A payment of ${amount} did not go through.`,
  });
  await notify(admin, autopay.tenant_id, "Rent Payment Failed", `Your rent payment of ${amount} did not go through. Please contact your landlord or pay another way.`, "/tenant/payments");
  await notifyLandlord(admin, autopay, "Rent Payment Failed", `An automatic rent payment of ${amount} did not go through.`);
  return true;
}

export async function recordRentSubscriptionEnded(
  admin: SupabaseClient,
  subscription: Stripe.Subscription
): Promise<boolean> {
  if (subscription.metadata?.type !== "rent_autopay") return false;
  const { data, error } = await admin
    .from("rp_rent_autopay")
    .update({ status: "ended", updated_at: new Date().toISOString() })
    .eq("stripe_subscription_id", subscription.id)
    .neq("status", "ended")
    .select("*");
  if (error) throw new Error(error.message);
  if (data && data.length > 0) {
    await notifyLandlord(admin, data[0] as RentAutopay, "Rent Collection Ended", "Automatic rent collection has ended for a lease.");
  }
  return true;
}

async function notify(
  admin: SupabaseClient,
  userId: string,
  title: string,
  body: string,
  actionUrl: string,
  type: "payment_received" | "general" = "general"
) {
  const { error } = await admin
    .from("rp_notifications")
    .insert({ user_id: userId, title, body, type, action_url: actionUrl });
  if (error) console.error(`Rent notification failed: ${error.message}`);
}

async function notifyLandlord(
  admin: SupabaseClient,
  autopay: RentAutopay,
  title: string,
  body: string,
  type: "payment_received" | "general" = "general"
) {
  const { landlordId } = await getLeaseContext(admin, autopay.lease_id);
  await notify(admin, landlordId, title, body, `/admin/leases/${autopay.lease_id}/rent-collection`, type);
}
