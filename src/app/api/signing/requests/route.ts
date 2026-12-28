import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createRequest, currentLandlord } from "@/lib/pdf-signing/service";
import { openForSigning } from "@/lib/pdf-signing/stamp";
import { normalizePhone } from "@/lib/texting/twilio";
import { MAX_PDF_BYTES } from "@/lib/pdf-signing/types";

export const runtime = "nodejs";
export const maxDuration = 30;

const fraction = z.number().min(0).max(1);
const signerSchema = z.object({
  role: z.enum(["tenant", "landlord"]),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().pipe(z.email()),
  fields: z
    .array(
      z.object({
        type: z.enum(["signature", "initials", "date"]),
        page: z.number().int().min(0),
        x: fraction,
        y: fraction,
        w: fraction,
        h: fraction,
      })
    )
    .max(300)
    .refine((fields) => fields.some((field) => field.type === "signature")),
});
const inputSchema = z.object({
  title: z.string().trim().min(1).max(150),
  // The tenant signs first, then the landlord.
  signers: z.tuple([
    signerSchema.extend({ role: z.literal("tenant"), phone: z.string().trim().max(40).optional() }),
    signerSchema.extend({ role: z.literal("landlord") }),
  ]),
});

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest) {
  const landlord = await currentLandlord();
  if (!landlord) return fail("Please sign in as a landlord", 401);

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return fail("Choose a PDF");
  if (file.size > MAX_PDF_BYTES) return fail("The PDF must be 4 MB or smaller");

  let json: unknown;
  try {
    json = JSON.parse(String(form.get("details")));
  } catch {
    return fail("The form could not be read");
  }
  const input = inputSchema.safeParse(json);
  if (!input.success) {
    return fail("Fill in the title, both names and emails, and place a signature for each person");
  }

  const [tenant, landlordSigner] = input.data.signers;
  const phone = tenant.phone ? normalizePhone(tenant.phone) : undefined;
  if (phone === null) return fail("The tenant's mobile number must be a Canadian or US number");

  const pdf = new Uint8Array(await file.arrayBuffer());
  try {
    const pageCount = (await openForSigning(pdf)).getPageCount();
    const outside = input.data.signers.some((s) => s.fields.some((f) => f.page >= pageCount));
    if (outside) return fail("A field is on a page that isn't in this PDF");
    const result = await createRequest({
      landlordId: landlord.id,
      title: input.data.title,
      origin: process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin,
      pdf,
      signers: [{ ...tenant, phone }, landlordSigner],
    });
    return NextResponse.json(result);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "The document could not be sent");
  }
}
