import { NextResponse, type NextRequest } from "next/server";
import { fail, withInspection } from "@/lib/inspections/route-helpers";
import { saveInspection } from "@/lib/inspections/service";
import { inspectionSchema } from "@/lib/inspections/types";

export const runtime = "nodejs";

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  const data = inspectionSchema.safeParse(await request.json().catch(() => null));
  if (!data.success) return fail(data.error.issues[0]?.message ?? "The report could not be read");
  return withInspection(params.id, async (inspection) => {
    await saveInspection(inspection, data.data);
    return NextResponse.json({ ok: true });
  });
}
