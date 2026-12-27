"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  createRentAutopay,
  stopRentAutopay,
  updateCardPayments,
} from "@/app/admin/actions/rent-autopay-actions";
import { DateDisplay } from "@/components/shared/date-display";
import { formatCurrency } from "@/lib/currency";
import type { RentAutopay } from "@/lib/rent-autopay";
import {
  DEFAULT_CARD_FEE_PERCENT,
  rentAmounts,
} from "@/lib/rent-autopay-schedule";

const STATUS_TEXT: Record<RentAutopay["status"], string> = {
  pending: "Waiting for your tenant to use one of the links",
  verifying: "Waiting for your tenant to verify their bank account",
  activating: "Starting collection",
  active: "Collecting automatically",
  past_due: "Last payment failed",
  ended: "Ended",
};

const inputClass =
  "w-full bg-surface-container-low rounded-xl px-4 py-3 text-sm text-primary font-medium outline-none focus:ring-2 focus:ring-secondary";
const labelClass = "block text-xs font-bold text-on-surface-variant mb-1.5";
const cardClass = "bg-surface-container-lowest rounded-2xl shadow-ambient-sm p-6";

interface Props {
  leaseId: string;
  monthlyRent: number;
  tenants: { id: string; name: string }[];
  defaultFirstDate: string;
  stripeConnected: boolean;
  origin: string;
  autopay: RentAutopay | null;
}

export function RentCollectionPanel(props: Props) {
  if (props.autopay) {
    return <CurrentSetup {...props} autopay={props.autopay} />;
  }
  if (!props.stripeConnected) {
    return (
      <div className={cardClass}>
        <p className="text-sm text-on-surface-variant">
          Connect your Stripe account in{" "}
          <Link href="/admin/settings" className="font-bold text-primary underline">
            Settings
          </Link>{" "}
          before collecting rent.
        </p>
      </div>
    );
  }
  if (props.tenants.length === 0) {
    return (
      <div className={cardClass}>
        <p className="text-sm text-on-surface-variant">
          Add a tenant to this lease before collecting rent.
        </p>
      </div>
    );
  }
  return <NewSetup {...props} />;
}

function NewSetup({ leaseId, monthlyRent, tenants, defaultFirstDate }: Props) {
  const [tenantId, setTenantId] = useState(tenants[0].id);
  const [firstDueDate, setFirstDueDate] = useState(defaultFirstDate);
  const [cardEnabled, setCardEnabled] = useState(false);
  const [feePercent, setFeePercent] = useState(String(DEFAULT_CARD_FEE_PERCENT));
  const [pending, startTransition] = useTransition();

  function submit() {
    startTransition(async () => {
      const result = await createRentAutopay(leaseId, {
        tenantId,
        firstDueDate,
        cardEnabled,
        cardFeePercent: Number(feePercent),
      });
      if (result.success) toast.success("Payment links created");
      else toast.error(result.error);
    });
  }

  return (
    <div className={`${cardClass} space-y-6 max-w-2xl`}>
      <p className="text-sm text-on-surface-variant">
        Your tenant opens a link once and approves the payments. Stripe then
        collects {formatCurrency(monthlyRent)} every month until the lease ends.
      </p>
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="tenant" className={labelClass}>
            Tenant who pays
          </label>
          <select
            id="tenant"
            value={tenantId}
            onChange={(e) => setTenantId(e.target.value)}
            className={inputClass}
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="first-date" className={labelClass}>
            First collection date
          </label>
          <input
            id="first-date"
            type="date"
            value={firstDueDate}
            onChange={(e) => setFirstDueDate(e.target.value)}
            className={inputClass}
          />
          <p className="text-xs text-on-surface-variant mt-1.5">
            Rent is collected on this day of every month.
          </p>
        </div>
      </div>
      <CardOption
        monthlyRent={monthlyRent}
        enabled={cardEnabled}
        onEnabledChange={setCardEnabled}
        feePercent={feePercent}
        onFeePercentChange={setFeePercent}
      />
      <button
        onClick={submit}
        disabled={pending}
        className="px-6 py-3 rounded-xl bg-primary text-on-primary text-sm font-bold hover:opacity-90 disabled:opacity-50"
      >
        {pending ? "Creating..." : "Create payment links"}
      </button>
    </div>
  );
}

function CardOption({
  monthlyRent,
  enabled,
  onEnabledChange,
  feePercent,
  onFeePercentChange,
}: {
  monthlyRent: number;
  enabled: boolean;
  onEnabledChange: (value: boolean) => void;
  feePercent: string;
  onFeePercentChange: (value: string) => void;
}) {
  const { feeCents, totalCents } = rentAmounts(
    monthlyRent,
    "card",
    Number(feePercent) || 0
  );
  return (
    <div className="space-y-3">
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onEnabledChange(e.target.checked)}
          className="mt-0.5 h-4 w-4"
        />
        <span>
          <span className="block font-bold text-primary">
            Accept debit and credit cards with an administrative fee
          </span>
          <span className="text-on-surface-variant">
            Mastercard doesn&apos;t allow an added fee on debit cards, and limits it
            on credit cards. Confirm with Stripe that you can charge this fee
            before turning it on.
          </span>
        </span>
      </label>
      {enabled && (
        <div className="pl-7">
          <label htmlFor="fee" className={labelClass}>
            Administrative fee (%)
          </label>
          <input
            id="fee"
            type="number"
            min="0.1"
            max="10"
            step="0.1"
            value={feePercent}
            onChange={(e) => onFeePercentChange(e.target.value)}
            className={`${inputClass} max-w-32`}
          />
          <p className="text-xs text-on-surface-variant mt-1.5">
            By card, your tenant pays {formatCurrency(totalCents / 100)} a month,
            which includes a {formatCurrency(feeCents / 100)} fee.
          </p>
        </div>
      )}
    </div>
  );
}

function CurrentSetup({
  leaseId,
  monthlyRent,
  origin,
  autopay,
}: Props & { autopay: RentAutopay }) {
  const [pending, startTransition] = useTransition();
  const [confirmStop, setConfirmStop] = useState(false);
  const [cardEnabled, setCardEnabled] = useState(autopay.card_enabled);
  const [feePercent, setFeePercent] = useState(String(Number(autopay.card_fee_percent)));

  const rent = Number(autopay.rent_amount);
  const card = rentAmounts(rent, "card", Number(autopay.card_fee_percent));
  const linksOpen = autopay.status === "pending" || autopay.status === "verifying";
  const canEditCard =
    autopay.status === "pending" && !autopay.stripe_checkout_session_id;
  const cardChanged =
    cardEnabled !== autopay.card_enabled ||
    (cardEnabled && Number(feePercent) !== Number(autopay.card_fee_percent));

  function run(
    action: () => Promise<{ success: true } | { success: false; error: string }>,
    done: string
  ) {
    startTransition(async () => {
      const result = await action();
      if (result.success) toast.success(done);
      else toast.error(result.error);
    });
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <div className={`${cardClass} space-y-4`}>
        <h2 className="font-headline text-lg font-bold text-primary">
          {STATUS_TEXT[autopay.status]}
        </h2>
        {autopay.last_error && (
          <p className="text-sm text-error">{autopay.last_error}</p>
        )}
        <dl className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <dt className="text-on-surface-variant">Rent</dt>
            <dd className="font-bold text-primary">{formatCurrency(rent)} a month</dd>
          </div>
          <div>
            <dt className="text-on-surface-variant">First collection</dt>
            <dd className="font-bold text-primary">
              <DateDisplay date={autopay.first_due_date} />
            </dd>
          </div>
          {autopay.method && (
            <div>
              <dt className="text-on-surface-variant">Paying by</dt>
              <dd className="font-bold text-primary">
                {autopay.method === "bank" ? "Bank transfer" : "Card"}
              </dd>
            </div>
          )}
          {autopay.end_date && (
            <div>
              <dt className="text-on-surface-variant">Stops</dt>
              <dd className="font-bold text-primary">
                <DateDisplay date={autopay.end_date} />
              </dd>
            </div>
          )}
        </dl>
        {rent !== monthlyRent && (
          <p className="text-sm text-error">
            The lease rent is now {formatCurrency(monthlyRent)}, but collection is
            still set to {formatCurrency(rent)}. Stop collection and create new
            links to use the new amount.
          </p>
        )}
      </div>

      {linksOpen && (
        <div className={`${cardClass} space-y-4`}>
          <h2 className="font-headline text-lg font-bold text-primary">
            Links for your tenant
          </h2>
          <PaymentLink
            title={`Bank transfer: ${formatCurrency(rent)} a month, no fee`}
            url={`${origin}/pay/${autopay.token}/bank`}
          />
          {autopay.card_enabled && (
            <PaymentLink
              title={`Debit or credit card: ${formatCurrency(card.totalCents / 100)} a month, includes ${formatCurrency(card.feeCents / 100)} administrative fee`}
              url={`${origin}/pay/${autopay.token}/card`}
            />
          )}
          {canEditCard && (
            <div className="space-y-4 pt-2">
              <CardOption
                monthlyRent={rent}
                enabled={cardEnabled}
                onEnabledChange={setCardEnabled}
                feePercent={feePercent}
                onFeePercentChange={setFeePercent}
              />
              {cardChanged && (
                <button
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => updateCardPayments(leaseId, cardEnabled, Number(feePercent)),
                      "Card payments updated"
                    )
                  }
                  className="px-5 py-2.5 rounded-xl bg-primary text-on-primary text-sm font-bold hover:opacity-90 disabled:opacity-50"
                >
                  Save card setting
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {confirmStop ? (
        <div className={`${cardClass} space-y-4`}>
          <p className="text-sm text-primary">
            Stop collecting rent for this lease? The links stop working, and your
            tenant would have to approve new ones to start again.
          </p>
          <div className="flex gap-3">
            <button
              disabled={pending}
              onClick={() =>
                run(() => stopRentAutopay(leaseId), "Rent collection stopped")
              }
              className="px-5 py-2.5 rounded-xl bg-error text-on-error text-sm font-bold hover:opacity-90 disabled:opacity-50"
            >
              {pending ? "Stopping..." : "Stop collection"}
            </button>
            <button
              onClick={() => setConfirmStop(false)}
              className="px-5 py-2.5 rounded-xl bg-surface-container-high text-primary text-sm font-bold"
            >
              Keep it running
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setConfirmStop(true)}
          className="text-sm font-bold text-error hover:underline"
        >
          Stop collection
        </button>
      )}
    </div>
  );
}

function PaymentLink({ title, url }: { title: string; url: string }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Could not copy the link");
    }
  }
  return (
    <div>
      <p className="text-sm font-bold text-primary mb-1.5">{title}</p>
      <div className="flex gap-2">
        <input readOnly aria-label={title} value={url} className={`${inputClass} min-w-0`} />
        <button
          onClick={copy}
          className="px-4 rounded-xl bg-secondary-container text-on-secondary-container text-sm font-bold hover:opacity-90"
        >
          Copy
        </button>
      </div>
    </div>
  );
}
