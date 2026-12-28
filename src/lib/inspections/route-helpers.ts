import { NextResponse } from "next/server";
import { currentLandlord } from "@/lib/pdf-signing/service";
import { getInspection, type Inspection } from "./service";

export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type Landlord = { id: string; name: string; email: string };

/** Runs a route for a landlord who owns the inspection, and turns thrown errors into messages. */
export async function withInspection(
  id: string,
  run: (inspection: Inspection, landlord: Landlord) => Promise<Response>
) {
  const user = await currentLandlord();
  if (!user) return fail("Please sign in as a landlord", 401);
  try {
    const inspection = await getInspection(id, user.id);
    if (!inspection) return fail("Inspection not found", 404);
    return await run(inspection, {
      id: user.id,
      name: `${user.first_name} ${user.last_name}`.trim(),
      email: user.email,
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Something went wrong");
  }
}
