import { redirect } from "next/navigation";
import { InspectionRows } from "@/components/inspections/inspection-rows";
import { listInspections } from "@/lib/inspections/service";
import { currentLandlord } from "@/lib/pdf-signing/service";

export const dynamic = "force-dynamic";

export default async function InspectionsPage() {
  const landlord = await currentLandlord();
  if (!landlord) redirect("/login");
  const rows = await listInspections(landlord.id);

  return (
    <section className="mx-auto max-w-3xl space-y-6 pb-24">
      <div>
        <h1 className="font-headline text-3xl font-extrabold text-primary">Move-in inspections</h1>
        <p className="text-sm text-on-surface-variant">
          Walk through with the tenant, one item at a time, and take photos as you go. You sign at the end, then
          the tenant gets the PDF by email to sign.
        </p>
      </div>
      <InspectionRows rows={rows} />
    </section>
  );
}
