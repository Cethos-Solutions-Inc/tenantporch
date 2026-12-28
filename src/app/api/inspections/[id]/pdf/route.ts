import type { NextRequest } from "next/server";
import { withInspection } from "@/lib/inspections/route-helpers";
import { reportPdf } from "@/lib/inspections/service";
import { pdfResponse } from "@/lib/pdf-signing/response";

export const runtime = "nodejs";
export const maxDuration = 60;

/** The report as it stands, before anyone signs. */
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  return withInspection(params.id, async (inspection, landlord) =>
    pdfResponse((await reportPdf(inspection, landlord.name)).pdf, "Inspection_report_draft.pdf")
  );
}
