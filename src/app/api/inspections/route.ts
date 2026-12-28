import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { fail } from "@/lib/inspections/route-helpers";
import { startInspection } from "@/lib/inspections/service";
import { currentLandlord } from "@/lib/pdf-signing/service";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const landlord = await currentLandlord();
  if (!landlord) return fail("Please sign in as a landlord", 401);
  const input = z.object({ leaseId: z.uuid() }).safeParse(await request.json().catch(() => null));
  if (!input.success) return fail("Choose a lease");
  try {
    const id = await startInspection(input.data.leaseId, {
      id: landlord.id,
      name: `${landlord.first_name} ${landlord.last_name}`.trim(),
    });
    return NextResponse.json({ id });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The inspection could not be started");
  }
}
