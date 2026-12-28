import { NextResponse, type NextRequest } from "next/server";
import { downloadPdf, openLink, pdfFilename } from "@/lib/pdf-signing/service";
import { pdfResponse } from "@/lib/pdf-signing/response";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, { params }: { params: { token: string } }) {
  const link = await openLink(params.token);
  if (link.state !== "open") return NextResponse.json({ error: "Not found" }, { status: 404 });
  return pdfResponse(
    await downloadPdf(link.request.original_path),
    pdfFilename(link.request.title, false)
  );
}
