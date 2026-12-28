import { redirect } from "next/navigation";
import { NewRequestForm } from "@/components/pdf-signing/new-request-form";
import { currentLandlord } from "@/lib/pdf-signing/service";
import { canText } from "@/lib/texting/service";

export default async function NewSigningRequestPage() {
  const landlord = await currentLandlord();
  if (!landlord) redirect("/login");
  return (
    <section className="mx-auto max-w-4xl space-y-6 pb-24">
      <h1 className="font-headline text-3xl font-extrabold text-primary">Send a PDF to sign</h1>
      <NewRequestForm
        canText={await canText(landlord.id, "documents")}
        landlord={{
          name: `${landlord.first_name} ${landlord.last_name}`.trim(),
          email: landlord.email,
        }}
      />
    </section>
  );
}
