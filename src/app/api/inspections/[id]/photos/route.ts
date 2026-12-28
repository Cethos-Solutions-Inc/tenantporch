import { NextResponse, type NextRequest } from "next/server";
import { fail, withInspection } from "@/lib/inspections/route-helpers";
import { storePhoto } from "@/lib/inspections/service";
import { MAX_FULL_PHOTO_BYTES, MAX_SMALL_PHOTO_BYTES } from "@/lib/inspections/types";
import { PDFDocument } from "pdf-lib";

export const runtime = "nodejs";
export const maxDuration = 30;

/** A photo that can't be drawn must fail now, not when the report is made. */
async function isJpeg(file: File) {
  try {
    await (await PDFDocument.create()).embedJpg(await file.arrayBuffer());
    return true;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const form = await request.formData();
  const full = form.get("full");
  const small = form.get("small");
  if (!(full instanceof File) || !(small instanceof File)) return fail("Choose a photo");
  if (full.size > MAX_FULL_PHOTO_BYTES || small.size > MAX_SMALL_PHOTO_BYTES) return fail("That photo is too big");
  if (!(await isJpeg(full)) || !(await isJpeg(small))) return fail("That photo could not be read");
  return withInspection(params.id, async (inspection) =>
    NextResponse.json(await storePhoto(inspection, full, small))
  );
}
