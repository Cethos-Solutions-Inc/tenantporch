import { ALBERTA_TIME } from "@/lib/pdf-signing/types";
import { createDb, textTenant } from "./service";

const DAYS_BEFORE = 3;

interface Lease {
  id: string;
  lease_type: string;
  start_date: string;
  end_date: string | null;
  first_rent_due_date: string | null;
  rent_due_day: number | null;
  monthly_rent: number;
  rp_properties: { landlord_id: string; address_line1: string };
  rp_lease_tenants: { user_id: string }[];
}

const addDays = (date: string, days: number) => {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
};

/** Dates are YYYY-MM-DD, so they compare as text. */
export function isRentDueOn(
  lease: Pick<Lease, "lease_type" | "start_date" | "end_date" | "first_rent_due_date" | "rent_due_day">,
  date: string
) {
  if (date === lease.first_rent_due_date) return true;
  if (date < (lease.first_rent_due_date ?? lease.start_date)) return false;
  if (lease.lease_type === "fixed" && lease.end_date && date > lease.end_date) return false;
  const [year, month, day] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day === Math.min(lease.rent_due_day ?? 1, lastDay);
}

/**
 * Messages tenants whose rent is due within three days. Runs daily: each due date
 * is texted once, and a day that was missed is caught up the next day.
 */
export async function sendRentReminders(now = new Date()) {
  const today = now.toLocaleDateString("en-CA", { timeZone: ALBERTA_TIME });
  const db = createDb();
  const { data, error } = await db
    .from("rp_leases")
    .select(
      "id, lease_type, start_date, end_date, first_rent_due_date, rent_due_day, monthly_rent, rp_properties!inner(landlord_id, address_line1), rp_lease_tenants(user_id)"
    )
    .eq("status", "active");
  if (error) throw new Error(error.message);

  let sent = 0;
  for (const lease of data as unknown as Lease[]) {
    const due = Array.from({ length: DAYS_BEFORE }, (_, i) => addDays(today, i + 1)).find((date) =>
      isRentDueOn(lease, date)
    );
    if (!due) continue;

    const month = `${due.slice(0, 7)}-01`;
    const { data: payments, error: paymentsError } = await db
      .from("rp_payments")
      .select("amount, payment_type")
      .eq("lease_id", lease.id)
      .gte("payment_for_month", month)
      .lt("payment_for_month", addDays(month, 32).slice(0, 8) + "01")
      .in("status", ["confirmed", "pending"]);
    if (paymentsError) throw new Error(paymentsError.message);
    const paid = payments
      .filter((payment) => (payment.payment_type ?? "rent") === "rent")
      .reduce((sum, payment) => sum + Number(payment.amount), 0);
    const owing = Number(lease.monthly_rent) - paid;
    if (owing <= 0) continue;

    const amount = owing.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const date = new Date(`${due}T00:00:00Z`).toLocaleDateString("en-CA", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });
    for (const { user_id: tenantId } of lease.rp_lease_tenants) {
      const result = await textTenant({
        landlordId: lease.rp_properties.landlord_id,
        tenantId,
        kind: "rent",
        body: `Rent of $${amount} for ${lease.rp_properties.address_line1} is due ${date}. If it's already paid or set to pay automatically, there's nothing to do.`,
        template: {
          key: "rent",
          values: [`$${amount}`, lease.rp_properties.address_line1, date],
        },
        dedupeKey: `rent:${lease.id}:${due}:${tenantId}`,
      });
      if (result.ok) sent += 1;
    }
  }
  return sent;
}
