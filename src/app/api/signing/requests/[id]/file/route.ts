import { NextResponse, type NextRequest } from "next/server";
import { currentLandlord, downloadPdf, getOwnRequest, pdfFilename } from "@/lib/pdf-signing/service";
import { pdfResponse } from "@/lib/pdf-signing/response";

export const runtime = "nodejs";

/** The signed PDF once everyone has signed, before that the original. */
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  const landlord = await currentLandlord();
  if (!landlord) return NextResponse.json({ error: "Please sign in as a landlord" }, { status: 401 });
  const request = await getOwnRequest(params.id, landlord.id);
  if (!request) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return pdfResponse(
    await downloadPdf(request.signed_path ?? request.original_path),
    pdfFilename(request.title, !!request.signed_path)
  );
}
