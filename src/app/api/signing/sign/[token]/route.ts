import { NextResponse, type NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import { clientOf, sign } from "@/lib/pdf-signing/service";

export const runtime = "nodejs";
export const maxDuration = 30;

const PREFIX = "data:image/png;base64,";
const png = z.string().startsWith(PREFIX).max(400_000);
const schema = z.object({
  name: z.string().trim().min(1).max(120),
  image: png,
  initials: png.nullable(),
  agreed: z.literal(true),
});

/** A picture that can't be drawn must fail now, not when the signed PDF is made. */
async function drawable(image: string) {
  try {
    const picture = await (await PDFDocument.create()).embedPng(image);
    return picture.width <= 2000 && picture.height <= 1000;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest, { params }: { params: { token: string } }) {
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return NextResponse.json(
      { error: "Add your name and signature, and tick the box to agree" },
      { status: 400 }
    );
  }
  const { name, image, initials } = input.data;
  if (!(await drawable(image)) || (initials && !(await drawable(initials)))) {
    return NextResponse.json({ error: "Your signature could not be read. Please redo it." }, { status: 400 });
  }
  const result = await sign(params.token, { name, image, initials }, clientOf(request.headers));
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
