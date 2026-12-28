import { NextResponse, type NextRequest } from "next/server";
import { withInspection } from "@/lib/inspections/route-helpers";
import { reopenInspection } from "@/lib/inspections/service";

export const runtime = "nodejs";

export async function POST(_request: NextRequest, { params }: { params: { id: string } }) {
  return withInspection(params.id, async (inspection, landlord) => {
    await reopenInspection(inspection, landlord.id);
    return NextResponse.json({ ok: true });
  });
}
