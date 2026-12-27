import Link from "next/link";
import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { Logo } from "@/components/shared/logo";
import { DateDisplay } from "@/components/shared/date-display";
import { formatCurrency } from "@/lib/currency";
import {
  activateFromSession,
  getAutopayByToken,
  getCollectionPlan,
  getLeaseContext,
} from "@/lib/rent-autopay";
import { rentAmounts, type RentMethod } from "@/lib/rent-autopay-schedule";
import { startPaymentSetup } from "./actions";
import { SubmitButton } from "./submit-button";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Pay rent",
  robots: { index: false },
};

export default async function PayPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string; method: string }>;
  searchParams: Promise<{ session_id?: string; error?: string }>;
}) {
  const { token, method: methodParam } = await params;
  const { session_id: sessionId, error } = await searchParams;
  if (methodParam !== "bank" && methodParam !== "card") notFound();
  const method: RentMethod = methodParam;

  // The tenant isn't signed in here. The 64-character random token is the
  // access check, and only what this page shows is read.
  const admin = createAdminClient();
  let autopay = await getAutopayByToken(admin, token);
  if (!autopay) notFound();

  // Back from Stripe: start collection now instead of waiting for the webhook.
  if (sessionId && sessionId === autopay.stripe_checkout_session_id) {
    try {
      await activateFromSession(admin, sessionId);
    } catch (err) {
      console.error("Activation on return failed, the webhook will retry:", err);
    }
    autopay = (await getAutopayByToken(admin, token))!;
  }

  const context = await getLeaseContext(admin, autopay.lease_id);
  const leaseOpen = context.leaseStatus === "active" || context.leaseStatus === "draft";

  if (autopay.status === "active" || autopay.status === "past_due") {
    return (
      <Shell address={context.address}>
        <Message
          title="Automatic rent payments are set up"
          body={`Rent is collected on day ${autopay.due_day} of each month from your ${autopay.method === "card" ? "card" : "bank account"}. To change or stop this, contact ${context.landlordName}.`}
        />
      </Shell>
    );
  }
  if (autopay.status === "activating") {
    return (
      <Shell address={context.address}>
        <Message
          title="Setting up your payments"
          body="This takes a few seconds. Refresh this page to check."
        />
      </Shell>
    );
  }
  if (
    autopay.status === "ended" ||
    !leaseOpen ||
    (method === "card" && !autopay.card_enabled)
  ) {
    return (
      <Shell address={context.address}>
        <Message
          title="This link isn't available"
          body={`Contact ${context.landlordName} for another way to pay.`}
        />
      </Shell>
    );
  }

  const rent = Number(autopay.rent_amount);
  const feePercent = Number(autopay.card_fee_percent);
  const { feeCents, totalCents } = rentAmounts(rent, method, feePercent);
  const cardTotal = rentAmounts(rent, "card", feePercent).totalCents;
  const { dueNow, next } = await getCollectionPlan(admin, autopay);
  const total = formatCurrency(totalCents / 100);
  const start = startPaymentSetup.bind(null, token, method);

  return (
    <Shell address={context.address}>
      <div className="space-y-6">
        <div>
          <h1 className="font-headline text-2xl font-extrabold text-primary tracking-tight">
            {method === "bank"
              ? "Pay rent by bank transfer"
              : "Pay rent by debit or credit card"}
          </h1>
          <p className="text-sm text-on-surface-variant mt-1">
            Rent to {context.landlordName}, collected automatically each month
          </p>
        </div>

        {(error || (autopay.last_error && autopay.status === "pending")) && (
          <p role="alert" className="text-sm text-error">
            {error
              ? "The payment page couldn't be opened. Please try again."
              : "Your last try didn't go through and nothing is set up yet. Please try again or use another account."}
          </p>
        )}
        {autopay.status === "verifying" && (
          <p className="text-sm bg-surface-container-low rounded-xl p-4 text-primary">
            Your bank account still has to be verified. Stripe sends two small
            deposits in 1 to 2 business days, then emails you a link to confirm the
            amounts. Payments start after that. You can also start again below with
            another account.
          </p>
        )}

        <dl className="text-sm divide-y divide-outline-variant/20">
          <Row label="Monthly rent" value={formatCurrency(rent)} />
          <Row
            label={
              method === "bank"
                ? "Fee for bank transfer"
                : `Administrative fee for paying by card (${feePercent}%)`
            }
            value={method === "bank" ? "None" : formatCurrency(feeCents / 100)}
          />
          <div className="flex justify-between py-4">
            <dt className="font-bold text-primary">Total each month</dt>
            <dd className="font-headline text-xl font-extrabold text-primary">
              {total}
            </dd>
          </div>
        </dl>

        <div className="text-sm text-on-surface-variant space-y-1">
          {dueNow ? (
            <p>
              {total} is collected when you finish, for rent due{" "}
              <DateDisplay date={dueNow} />. The next payment is on{" "}
              <DateDisplay date={next} />.
            </p>
          ) : (
            <p>
              Nothing is collected today. The first payment is on{" "}
              <DateDisplay date={next} />.
            </p>
          )}
          <p>
            Payments repeat on day {autopay.due_day} of each month
            {autopay.end_date ? (
              <>
                {" "}
                until the lease ends on <DateDisplay date={autopay.end_date} />
              </>
            ) : null}
            .
          </p>
        </div>

        <form action={start}>
          <SubmitButton
            label={method === "bank" ? "Connect bank account" : "Enter card details"}
          />
        </form>

        {method === "card" ? (
          <p className="text-sm text-on-surface-variant">
            To avoid the fee,{" "}
            <Link href={`/pay/${token}/bank`} className="font-bold text-primary underline">
              pay {formatCurrency(rent)} by bank transfer
            </Link>
            .
          </p>
        ) : (
          autopay.card_enabled && (
            <p className="text-sm text-on-surface-variant">
              You can also{" "}
              <Link href={`/pay/${token}/card`} className="font-bold text-primary underline">
                pay by debit or credit card
              </Link>
              , {formatCurrency(cardTotal / 100)} a month including a {feePercent}%
              administrative fee.
            </p>
          )
        )}
      </div>
    </Shell>
  );
}

function Shell({
  address,
  children,
}: {
  address: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-surface">
      <header className="bg-surface-container-lowest shadow-ambient-sm">
        <div className="max-w-xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <Logo height={28} />
          <span className="text-sm text-on-surface-variant text-right">{address}</span>
        </div>
      </header>
      <main className="max-w-xl mx-auto px-4 sm:px-6 py-8">
        <div className="bg-surface-container-lowest rounded-2xl shadow-ambient-sm p-6 sm:p-8">
          {children}
        </div>
        <p className="text-xs text-on-surface-variant text-center mt-6">
          Payments are processed by Stripe. TenantPorch doesn&apos;t store your bank
          or card details.
        </p>
      </main>
    </div>
  );
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <h1 className="font-headline text-2xl font-extrabold text-primary tracking-tight">
        {title}
      </h1>
      <p className="text-sm text-on-surface-variant mt-2">{body}</p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-3">
      <dt className="text-on-surface-variant">{label}</dt>
      <dd className="font-bold text-primary">{value}</dd>
    </div>
  );
}
