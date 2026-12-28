"use client";

import { useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import {
  MAX_PDF_BYTES,
  type PlaceableType,
  type PlacedField,
  type SignerRole,
} from "@/lib/pdf-signing/types";
import { PdfPages } from "./pdf-pages";

type Placed = PlacedField & { type: PlaceableType; id: number; role: SignerRole };

// Fractions of a letter page. A click sets the left end of the line to sign on.
const SIZE: Record<PlaceableType, { w: number; h: number }> = {
  signature: { w: 0.36, h: 0.05 },
  initials: { w: 0.09, h: 0.03 },
  date: { w: 0.24, h: 0.025 },
};
const COLOUR: Record<SignerRole, string> = { tenant: "#b4500f", landlord: "#273f4f" };
const ROLES: SignerRole[] = ["tenant", "landlord"];
const TYPES: PlaceableType[] = ["signature", "initials", "date"];

const inputClass = "mt-1 w-full rounded-xl bg-surface-container-low px-4 py-3 text-sm font-normal";

export function NewRequestForm({
  landlord,
  canText,
}: {
  landlord: { name: string; email: string };
  canText: boolean;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<ArrayBuffer | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [title, setTitle] = useState("");
  const [people, setPeople] = useState({ tenant: { name: "", email: "" }, landlord });
  const [phone, setPhone] = useState("");
  const [tool, setTool] = useState<{ role: SignerRole; type: PlaceableType }>({
    role: "tenant",
    type: "signature",
  });
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [nextId, setNextId] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    setError("");
    if (chosen.size > MAX_PDF_BYTES) {
      setError("The PDF must be 4 MB or smaller.");
      return;
    }
    setPlaced([]);
    setPageCount(0);
    setFile(chosen);
    setData(await chosen.arrayBuffer());
    if (!title) setTitle(chosen.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " "));
  }

  function place(event: MouseEvent<HTMLDivElement>, page: number) {
    const box = event.currentTarget.getBoundingClientRect();
    const { w, h } = SIZE[tool.type];
    const x = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1 - w);
    const y = Math.min(Math.max((event.clientY - box.top) / box.height - h, 0), 1 - h);
    setPlaced([...placed, { ...tool, id: nextId, page, x, y, w, h }]);
    setNextId(nextId + 1);
  }

  /** Repeats a person's last initials at the same spot on pages that have none. */
  function repeatInitials(role: SignerRole) {
    const mine = placed.filter((field) => field.role === role && field.type === "initials");
    const last = mine[mine.length - 1];
    const copies = Array.from({ length: pageCount }, (_, page) => page)
      .filter((page) => !mine.some((field) => field.page === page))
      .map((page, i) => ({ ...last, page, id: nextId + i }));
    setPlaced([...placed, ...copies]);
    setNextId(nextId + copies.length);
  }

  const missing = !file
    ? "Choose a PDF."
    : !title.trim()
      ? "Enter a title."
      : ROLES.some((role) => !people[role].name.trim() || !people[role].email.trim())
        ? "Enter both names and emails."
        : ROLES.some((role) => !placed.some((f) => f.role === role && f.type === "signature"))
          ? "Place a signature for the tenant and for the landlord."
          : "";

  async function send() {
    setBusy(true);
    setError("");
    const form = new FormData();
    form.set("file", file!);
    form.set(
      "details",
      JSON.stringify({
        title,
        signers: ROLES.map((role) => ({
          role,
          ...people[role],
          ...(role === "tenant" && phone.trim() ? { phone } : {}),
          fields: placed
            .filter((field) => field.role === role)
            .map(({ type, page, x, y, w, h }) => ({ type, page, x, y, w, h })),
        })),
      })
    );
    try {
      const response = await fetch("/api/signing/requests", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      router.push("/admin/signing");
      router.refresh();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The document could not be sent.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-4 rounded-2xl bg-surface-container-lowest p-6 shadow-ambient-sm sm:grid-cols-2">
        <label className="text-sm font-semibold">
          PDF
          <input
            type="file"
            accept="application/pdf"
            onChange={(event) => choose(event.target.files?.[0])}
            className={inputClass}
          />
        </label>
        <label className="text-sm font-semibold">
          Title shown to signers
          <input value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
        </label>
        {ROLES.map((role) => (
          <fieldset key={role} className="space-y-3">
            <legend className="text-sm font-bold" style={{ color: COLOUR[role] }}>
              {role === "tenant" ? "Tenant (signs first)" : "Landlord (signs second)"}
            </legend>
            {(["name", "email"] as const).map((key) => (
              <label key={key} className="block text-sm font-semibold">
                {key === "name" ? "Full legal name" : "Email"}
                <input
                  type={key === "email" ? "email" : "text"}
                  value={people[role][key]}
                  onChange={(e) =>
                    setPeople({ ...people, [role]: { ...people[role], [key]: e.target.value } })
                  }
                  className={inputClass}
                />
              </label>
            ))}
            {role === "tenant" && canText && (
              <label className="block text-sm font-semibold">
                Mobile number (optional)
                <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputClass} />
                <span className="mt-1 block font-normal text-on-surface-variant">
                  Also texts them the link. Add it only if they agreed to get texts.
                </span>
              </label>
            )}
          </fieldset>
        ))}
      </section>

      {data && (
        <>
          <div className="sticky top-2 z-20 space-y-2 rounded-2xl bg-surface-container-lowest p-4 shadow-ambient">
            <p className="text-sm">
              Pick a field, then click the left end of its line in the document. Click a placed field to remove it.
            </p>
            <div className="flex flex-wrap gap-2">
              {ROLES.map((role) =>
                TYPES.map((type) => {
                  const active = tool.role === role && tool.type === type;
                  return (
                    <button
                      key={`${role}-${type}`}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setTool({ role, type })}
                      className="rounded-lg px-3 py-2 text-xs font-bold capitalize"
                      style={{
                        border: `2px solid ${COLOUR[role]}`,
                        background: active ? COLOUR[role] : "white",
                        color: active ? "white" : COLOUR[role],
                      }}
                    >
                      {role} {type}
                    </button>
                  );
                })
              )}
              {ROLES.filter((role) => placed.some((f) => f.role === role && f.type === "initials")).map(
                (role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => repeatInitials(role)}
                    className="px-2 py-2 text-xs font-semibold text-primary underline"
                  >
                    Repeat {role} initials on every page
                  </button>
                )
              )}
            </div>
          </div>
          <PdfPages
            data={data}
            onReady={setPageCount}
            overlay={(page) => (
              <div
                className="absolute inset-0 cursor-crosshair"
                data-testid={`page-${page + 1}`}
                onClick={(event) => place(event, page)}
              >
                {placed
                  .filter((field) => field.page === page)
                  .map((field) => (
                    <button
                      key={field.id}
                      type="button"
                      title="Remove"
                      aria-label={`Remove ${field.role} ${field.type} on page ${page + 1}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setPlaced(placed.filter((other) => other.id !== field.id));
                      }}
                      className="absolute overflow-hidden rounded-sm px-1 text-left text-[10px] font-bold capitalize text-white"
                      style={{
                        left: `${field.x * 100}%`,
                        top: `${field.y * 100}%`,
                        width: `${field.w * 100}%`,
                        height: `${field.h * 100}%`,
                        background: `${COLOUR[field.role]}cc`,
                      }}
                    >
                      {field.role} {field.type}
                    </button>
                  ))}
              </div>
            )}
          />
        </>
      )}

      <div className="space-y-2 rounded-2xl bg-surface-container-lowest p-6 shadow-ambient-sm">
        {error && (
          <p role="alert" className="rounded-xl bg-error-container px-4 py-3 text-sm text-on-error-container">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={send}
          disabled={!!missing || busy}
          className="w-full rounded-xl bg-primary py-3.5 font-bold text-on-primary disabled:opacity-50"
        >
          {busy ? "Sending…" : `Send to ${people.tenant.email.trim() || "the tenant"}`}
        </button>
        <p className="text-center text-sm text-on-surface-variant">
          {missing || `This emails${phone.trim() ? " and texts" : ""} the tenant now. You get your own link once they have signed.`}
        </p>
      </div>
    </div>
  );
}
