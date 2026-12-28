"use client";

import { useEffect, useState } from "react";
import { CONSENT_TEXT, type PlacedField } from "@/lib/pdf-signing/types";
import { PdfPages } from "./pdf-pages";
import { SignatureInput } from "./signature-input";

export function SignForm({
  token,
  name: expectedName,
  fields,
}: {
  token: string;
  name: string;
  fields: PlacedField[];
}) {
  const [pdf, setPdf] = useState<ArrayBuffer | null>(null);
  const [ready, setReady] = useState(false);
  const [name, setName] = useState(expectedName);
  const [signature, setSignature] = useState<string | null>(null);
  const [initials, setInitials] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ allSigned: boolean } | null>(null);

  const documentUrl = `/api/signing/sign/${token}/document`;
  const needsInitials = fields.some((field) => field.type === "initials");
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => Array.from(word)[0].toUpperCase())
    .join("");

  useEffect(() => {
    fetch(documentUrl)
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.arrayBuffer();
      })
      .then(setPdf)
      .catch(() => setError("The document could not be loaded. Please reload the page."));
  }, [documentUrl]);

  const missing = !name.trim()
    ? "Enter your full name."
    : !signature
      ? "Add your signature."
      : needsInitials && !initials
        ? "Add your initials."
        : !agreed
          ? "Tick the box to agree."
          : "";

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/signing/sign/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          image: signature,
          initials: needsInitials ? initials : null,
          agreed,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setDone({ allSigned: result.allSigned });
      window.scrollTo(0, 0);
    } catch (problem) {
      setError(
        problem instanceof Error && problem.message
          ? problem.message
          : "Your signature could not be sent. Check your connection and try again."
      );
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <section className="rounded-2xl bg-surface-container-lowest p-8 text-center shadow-ambient-sm" role="status">
        <h2 className="font-headline text-xl font-bold text-primary">Your signature is saved</h2>
        <p className="mt-2 text-sm text-on-surface-variant">
          {done.allSigned
            ? "Everyone has signed. The signed PDF is on its way to your email."
            : "You'll get the signed PDF by email once everyone has signed. You can close this page."}
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section aria-label="Document">
        {pdf && (
          <PdfPages
            data={pdf}
            onReady={() => setReady(true)}
            overlay={(page) =>
              fields
                .filter((field) => field.page === page)
                .map((field, i) => (
                  <Placeholder
                    key={i}
                    field={field}
                    image={field.type === "signature" ? signature : field.type === "initials" ? initials : null}
                  />
                ))
            }
          />
        )}
        {pdf && (
          <p className="pt-2 text-center text-sm">
            <a href={documentUrl} target="_blank" rel="noreferrer" className="font-semibold text-primary underline">
              Open the PDF in a new tab
            </a>
          </p>
        )}
      </section>

      {ready && (
        <section className="space-y-5 rounded-2xl bg-surface-container-lowest p-6 shadow-ambient-sm sm:p-8">
          <h2 className="font-headline text-lg font-bold text-on-surface">Sign the document</h2>
          <label className="block text-sm font-semibold text-on-surface">
            Full legal name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              autoComplete="name"
              className="mt-2 w-full rounded-xl bg-surface-container-low px-4 py-3 text-base font-normal"
            />
          </label>
          <SignatureInput label="Your signature" typed={name} onChange={setSignature} />
          {needsInitials && <SignatureInput label="Your initials" typed={letters} onChange={setInitials} />}
          <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-surface-container-low px-4 py-4 text-sm leading-relaxed">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(event) => setAgreed(event.target.checked)}
              className="mt-1 h-5 w-5 flex-shrink-0 accent-primary"
            />
            {CONSENT_TEXT}
          </label>
          <button
            type="button"
            onClick={submit}
            disabled={!!missing || busy}
            className="w-full rounded-xl bg-primary py-3.5 font-headline text-base font-bold text-on-primary disabled:opacity-50"
          >
            {busy ? "Saving your signature…" : "Sign"}
          </button>
          {missing && <p className="text-center text-sm text-on-surface-variant">{missing}</p>}
        </section>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-error-container px-4 py-3 text-sm text-on-error-container">
          {error}
        </p>
      )}
    </div>
  );
}

function Placeholder({ field, image }: { field: PlacedField; image: string | null }) {
  const style = {
    left: `${field.x * 100}%`,
    top: `${field.y * 100}%`,
    width: `${field.w * 100}%`,
    height: `${field.h * 100}%`,
  };
  if (image) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={image} alt="" className="absolute object-contain object-left-bottom" style={style} />;
  }
  return (
    <span
      className="absolute flex items-center overflow-hidden rounded-sm px-1 text-[10px] font-semibold"
      style={{ ...style, background: "rgba(232,115,44,0.18)", color: "#8a3d0c" }}
    >
      {field.type === "date" ? "Date added when you sign" : `Your ${field.type}`}
    </span>
  );
}
