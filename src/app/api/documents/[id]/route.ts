import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { documentFileLink } from "@/lib/property-documents";

export const dynamic = "force-dynamic";

/** Opens a stored document for anyone the database lets read its record. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: doc } = await supabase
    .from("rp_documents")
    .select("id, property_id")
    .eq("id", id)
    .maybeSingle();

  const link = doc?.property_id
    ? await documentFileLink(doc.property_id, doc.id)
    : null;
  if (!link) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }

  const res = NextResponse.redirect(link);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}
