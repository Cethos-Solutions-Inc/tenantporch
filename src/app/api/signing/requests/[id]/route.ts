import { NextResponse, type NextRequest } from "next/server";
import { advance, cancelRequest, currentLandlord, saveToDocuments } from "@/lib/pdf-signing/service";

export const runtime = "nodejs";
export const maxDuration = 30;

/** action "send": email the next link, or the signed copy. action "cancel": stop signing. action "file": save the signed copy under Documents. */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const landlord = await currentLandlord();
  if (!landlord) return NextResponse.json({ error: "Please sign in as a landlord" }, { status: 401 });
  const { action } = await request.json().catch(() => ({ action: null }));
  try {
    if (action === "send") {
      return NextResponse.json({ emailError: await advance(params.id, landlord.id) });
    }
    if (action === "cancel") {
      await cancelRequest(params.id, landlord.id);
      return NextResponse.json({ emailError: null });
    }
    if (action === "file") {
      await saveToDocuments(params.id, landlord.id);
      return NextResponse.json({ emailError: null });
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Something went wrong" },
      { status: 400 }
    );
  }
}
