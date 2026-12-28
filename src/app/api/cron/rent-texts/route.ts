import { NextResponse, type NextRequest } from "next/server";
import { sendRentReminders } from "@/lib/texting/rent-reminders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Called daily by Vercel (see vercel.json), which sends CRON_SECRET. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ sent: await sendRentReminders() });
  } catch (error) {
    console.error("Rent reminder texts failed", error);
    return NextResponse.json({ error: "Rent reminders failed" }, { status: 500 });
  }
}
