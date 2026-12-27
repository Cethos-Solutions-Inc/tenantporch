import Link from "next/link";
import { formatCurrency } from "@/lib/currency";
import type { RentAutopay } from "@/lib/rent-autopay";
import { rentAmounts } from "@/lib/rent-autopay-schedule";

export function AutopayCard({ autopay }: { autopay: RentAutopay }) {
  const rent = Number(autopay.rent_amount);
  const feePercent = Number(autopay.card_fee_percent);
  const card = rentAmounts(rent, "card", feePercent);

  if (autopay.status === "active" || autopay.status === "past_due") {
    return (
      <div className="bg-surface-container-lowest rounded-xl p-6 shadow-ambient-sm">
        <h2 className="font-headline font-bold text-primary">
          Automatic payments are on
        </h2>
        <p className="text-sm text-on-surface-variant mt-1">
          {autopay.status === "past_due"
            ? "Your last payment did not go through. Please contact your landlord or pay another way."
            : `Rent is collected from your ${autopay.method === "card" ? "card" : "bank account"} on day ${autopay.due_day} of each month. You don't need to pay separately.`}
        </p>
      </div>
    );
  }

  return (
    <div className="bg-surface-container-lowest rounded-xl p-6 shadow-ambient-sm">
      <h2 className="font-headline font-bold text-primary">
        Pay rent automatically each month
      </h2>
      <div className="flex flex-wrap gap-3 mt-4">
        <Link
          href={`/pay/${autopay.token}/bank`}
          className="px-5 py-3 rounded-xl bg-primary text-on-primary text-sm font-bold hover:opacity-90"
        >
          Bank transfer: {formatCurrency(rent)}, no fee
        </Link>
        {autopay.card_enabled && (
          <Link
            href={`/pay/${autopay.token}/card`}
            className="px-5 py-3 rounded-xl bg-surface-container-high text-primary text-sm font-bold hover:opacity-90"
          >
            Debit or credit card: {formatCurrency(card.totalCents / 100)},
            includes {feePercent}% administrative fee
          </Link>
        )}
      </div>
    </div>
  );
}
