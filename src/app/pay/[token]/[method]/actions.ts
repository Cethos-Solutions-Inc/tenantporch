"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createSetupSession,
  getAutopayByToken,
  getLeaseContext,
} from "@/lib/rent-autopay";
import type { RentMethod } from "@/lib/rent-autopay-schedule";

export async function startPaymentSetup(token: string, method: RentMethod) {
  const path = `/pay/${token}/${method}`;
  let url: string;
  try {
    const admin = createAdminClient();
    const autopay = await getAutopayByToken(admin, token);
    if (
      !autopay ||
      (method !== "bank" && method !== "card") ||
      (method === "card" && !autopay.card_enabled) ||
      (autopay.status !== "pending" && autopay.status !== "verifying")
    ) {
      throw new Error("This link can't be used right now");
    }
    const { leaseStatus } = await getLeaseContext(admin, autopay.lease_id);
    if (leaseStatus !== "active" && leaseStatus !== "draft") {
      throw new Error("The lease has ended");
    }
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    const origin = `${h.get("x-forwarded-proto") ?? "https"}://${host}`;
    url = await createSetupSession(admin, autopay, method, origin);
  } catch (err) {
    console.error("Payment setup error:", err);
    redirect(`${path}?error=1`);
  }
  redirect(url);
}
