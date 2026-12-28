import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { clientOf, sign } from "@/lib/pdf-signing/service";
import { drawable } from "@/lib/pdf-signing/stamp";
import { MAX_REASONS } from "@/lib/pdf-signing/types";

export const runtime = "nodejs";
export const maxDuration = 30;

const PREFIX = "data:image/png;base64,";
const png = z.string().startsWith(PREFIX).max(400_000);
const schema = z.object({
  name: z.string().trim().min(1).max(120),
  image: png,
  initials: png.nullable(),
  agreed: z.literal(true),
  answer: z
    .object({ agreed: z.boolean(), reasons: z.string().trim().max(MAX_REASONS).nullable() })
    .nullish(),
});

export async function POST(request: NextRequest, { params }: { params: { token: string } }) {
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return NextResponse.json(
      { error: "Add your name and signature, and tick the box to agree" },
      { status: 400 }
    );
  }
  const { name, image, initials, answer = null } = input.data;
  if (!(await drawable(image)) || (initials && !(await drawable(initials)))) {
    return NextResponse.json({ error: "Your signature could not be read. Please redo it." }, { status: 400 });
  }
  const result = await sign(params.token, { name, image, initials, answer }, clientOf(request.headers));
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}
