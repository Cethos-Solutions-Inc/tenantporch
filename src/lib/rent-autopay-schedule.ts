/**
 * Pure date and money rules for automatic rent collection.
 * Dates are YYYY-MM-DD strings in the property's local calendar (Alberta).
 */

export const RENT_TIME_ZONE = "America/Edmonton";
/** Platform fee on rent, the same rate the one-time checkout uses. */
export const PLATFORM_FEE_PERCENT = 1;
export const DEFAULT_CARD_FEE_PERCENT = 4;

export type RentMethod = "bank" | "card";

export function localDate(at: Date = new Date()): string {
  return at.toLocaleDateString("en-CA", { timeZone: RENT_TIME_ZONE });
}

/** First of the month for a due date, as stored in rp_payments.payment_for_month. */
export function monthOf(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function addMonths(date: string, count: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + count, d)).toISOString().slice(0, 10);
}

/** The first due day on or after `from`. */
export function nextDueDate(from: string, dueDay: number): string {
  const candidate = `${from.slice(0, 8)}${String(dueDay).padStart(2, "0")}`;
  return candidate >= from ? candidate : addMonths(candidate, 1);
}

/**
 * What is owed when the tenant authorizes payment on `today`:
 * `dueNow` is the most recent due date that has arrived (null if none has),
 * and `next` is the following due date.
 */
export function collectionDates(
  firstDueDate: string,
  dueDay: number,
  today: string
): { dueNow: string | null; next: string } {
  if (today < firstDueDate) return { dueNow: null, next: firstDueDate };
  const upcoming = nextDueDate(today, dueDay);
  return upcoming === today
    ? { dueNow: today, next: addMonths(today, 1) }
    : { dueNow: addMonths(upcoming, -1), next: upcoming };
}

export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

export function rentAmounts(
  rent: number,
  method: RentMethod,
  cardFeePercent: number
) {
  const rentCents = toCents(rent);
  const feeCents =
    method === "card" ? Math.round((rentCents * cardFeePercent) / 100) : 0;
  return { rentCents, feeCents, totalCents: rentCents + feeCents };
}

/**
 * Stripe takes its processing fee from the platform, so the card fee goes to
 * the platform along with the platform's own percentage of the rent.
 */
export function applicationFeePercent(rentCents: number, feeCents: number) {
  const platformCents = (rentCents * PLATFORM_FEE_PERCENT) / 100 + feeCents;
  return Math.round((platformCents / (rentCents + feeCents)) * 10000) / 100;
}
