import type { NextRequest } from "next/server";
import { z } from "zod";
import { fail, withInspection } from "@/lib/inspections/route-helpers";
import { loadPhoto } from "@/lib/inspections/service";

export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string; photoId: string } }
) {
  if (!z.uuid().safeParse(params.photoId).success) return fail("Photo not found", 404);
  const size = request.nextUrl.searchParams.get("size") === "full" ? "full" : "small";
  return withInspection(params.id, async (inspection) =>
    new Response(Buffer.from(await loadPhoto(inspection.id, params.photoId, size)), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400, immutable" },
    })
  );
}
