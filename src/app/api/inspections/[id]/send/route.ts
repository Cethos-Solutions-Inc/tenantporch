import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { fail, withInspection } from "@/lib/inspections/route-helpers";
import { sendInspection } from "@/lib/inspections/service";
import { clientOf } from "@/lib/pdf-signing/service";
import { drawable } from "@/lib/pdf-signing/stamp";

export const runtime = "nodejs";
export const maxDuration = 60;

const schema = z.object({
  name: z.string().trim().min(1).max(120),
  image: z.string().startsWith("data:image/png;base64,").max(400_000),
  agreed: z.literal(true),
});

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return fail("Add your name and signature, and tick the box to agree");
  const { name, image } = input.data;
  if (!(await drawable(image))) return fail("Your signature could not be read. Please redo it.");
  return withInspection(params.id, async (inspection, landlord) =>
    NextResponse.json(
      await sendInspection({
        inspection,
        landlord,
        signature: { name, image, client: clientOf(request.headers) },
        origin: process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin,
      })
    )
  );
}
