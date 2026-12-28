"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CONSENT_TEXT, MAX_REASONS, REPORT_CONSENT, type EarlierMarks, type PlacedField, type ReportAnswer } from "@/lib/pdf-signing/types";
import { PdfPages } from "./pdf-pages";
import { Sheet } from "./sheet";
import { SignatureInput } from "./signature-input";

type Mark = "signature" | "initials";

const VERB: Record<Mark, string> = { signature: "Sign here", initials: "Initial here" };
const isMark = (field: PlacedField) => field.type === "signature" || field.type === "initials";
const primaryButton =
  "rounded-xl bg-primary font-headline text-base font-bold text-on-primary disabled:opacity-50";

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => Array.from(word)[0].toUpperCase())
    .join("");

export function SignForm({
  token,
  name: expectedName,
  fields: unordered,
  earlier,
}: {
  token: string;
  name: string;
  fields: PlacedField[];
  earlier: EarlierMarks[];
}) {
  const router = useRouter();
  const [pdf, setPdf] = useState<ArrayBuffer | null>(null);
  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [name, setName] = useState(expectedName);
  const [images, setImages] = useState<Record<Mark, string | null>>({ signature: null, initials: null });
  /** Positions in `fields` that the signer has signed or initialled. */
  const [marked, setMarked] = useState<number[]>([]);
  const [sheet, setSheet] = useState<{ mark: Mark; field: number } | "finish" | null>(null);
  /** The field last seen on screen. Kept by position so it never vouches for the one after it. */
  const [visible, setVisible] = useState<number | null>(null);
  const [answer, setAnswer] = useState<{ agreed: boolean | null; reasons: string }>({ agreed: null, reasons: "" });
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const elements = useRef<(HTMLButtonElement | null)[]>([]);

  const documentUrl = `/api/signing/sign/${token}/document`;
  const fields = useMemo(
    () => [...unordered].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x),
    [unordered]
  );
  const total = fields.filter(isMark).length;
  const asked = fields.some((field) => field.type === "agree");
  const given: ReportAnswer | null =
    answer.agreed === null ? null : { agreed: answer.agreed, reasons: answer.agreed ? null : answer.reasons.trim() };
  const answered = !asked || (!!given && (given.agreed || !!given.reasons));
  const next = fields.findIndex((field, i) => isMark(field) && !marked.includes(i));
  const finished = next === -1;
  const inView = visible === next;

  useEffect(() => {
    fetch(documentUrl)
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.arrayBuffer();
      })
      .then(setPdf)
      .catch(() => setError("The document could not be loaded. Please reload the page."));
  }, [documentUrl]);

  function scrollTo(index: number) {
    elements.current[index]?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // Once started, move to the next field each time one is done.
  useEffect(() => {
    if (started && !sheet && next !== -1) scrollTo(next);
  }, [started, sheet, next]);

  useEffect(() => {
    const element = elements.current[next];
    if (!ready || !element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting ? next : null), {
      // The bar at the bottom covers this much of the page.
      rootMargin: "0px 0px -88px 0px",
      threshold: 0.9,
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready, next]);

  function press(index: number) {
    const type = fields[index].type as Mark;
    setStarted(true);
    if (!images[type] || marked.includes(index)) setSheet({ mark: type, field: index });
    else setMarked([...marked, index]);
  }

  function adopt(mark: Mark, field: number, image: string, newName: string) {
    setImages({ ...images, [mark]: image });
    setName(newName);
    if (!marked.includes(field)) setMarked([...marked, field]);
    setSheet(null);
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/signing/sign/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, image: images.signature, initials: images.initials, agreed, answer: given }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setSheet(null);
      setDone(true);
      window.scrollTo(0, 0);
      // The server now shows this link as signed, with everyone's status.
      router.refresh();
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
      </section>
    );
  }

  const alert = error && (
    <p role="alert" className="rounded-xl bg-error-container px-4 py-3 text-sm text-on-error-container">
      {error}
    </p>
  );

  return (
    <div className="space-y-6 pb-28">
      {pdf && (
        <section aria-label="Document">
          <PdfPages
            data={pdf}
            onReady={() => setReady(true)}
            overlay={(page) => [
              ...earlier.flatMap((marks, i) =>
                marks.fields
                  .filter((field) => field.page === page)
                  .map((field, k) => <EarlierMark key={`earlier-${i}-${k}`} field={field} marks={marks} />)
              ),
              ...fields.map((field, i) =>
                field.page !== page ? null : (
                  field.type === "agree" || field.type === "disagree" || field.type === "reasons" ? (
                    <Answer key={i} field={field} answer={given} />
                  ) : (
                  <Field
                    key={i}
                    buttonRef={(element) => {
                      elements.current[i] = element;
                    }}
                    field={field}
                    image={marked.includes(i) ? images[field.type as Mark] : null}
                    current={started && i === next}
                    onPress={() => press(i)}
                  />
                  )
                )
              ),
            ]}
          />
          <p className="pt-2 text-center text-sm">
            <a href={documentUrl} target="_blank" rel="noreferrer" className="font-semibold text-primary underline">
              Open the PDF in a new tab
            </a>
          </p>
        </section>
      )}
      {sheet !== "finish" && alert}

      {ready && (
        <div className="fixed inset-x-0 bottom-0 z-30 bg-surface-container-lowest pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_rgba(0,0,0,0.12)]">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3">
            <p className="text-sm text-on-surface-variant" role="status">
              {finished ? "All done. Finish to sign." : `${marked.length} of ${total} done`}
            </p>
            <button
              type="button"
              onClick={() => {
                if (finished) setSheet("finish");
                else if (!started) setStarted(true);
                else if (inView) press(next);
                else scrollTo(next);
              }}
              className={`${primaryButton} min-w-36 px-6 py-3`}
            >
              {finished ? "Finish" : !started ? "Start" : inView ? VERB[fields[next].type as Mark] : "Next"}
            </button>
          </div>
        </div>
      )}

      {sheet && sheet !== "finish" && (
        <AdoptSheet
          mark={sheet.mark}
          name={name}
          onClose={() => setSheet(null)}
          onAdopt={(image, newName) => adopt(sheet.mark, sheet.field, image, newName)}
        />
      )}
      {sheet === "finish" && (
        <Sheet title="Finish signing" onClose={() => !busy && setSheet(null)}>
          {asked && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">Does this report fairly show the condition of the home?</legend>
              {([true, false] as const).map((value) => (
                <label
                  key={String(value)}
                  className="flex cursor-pointer items-start gap-3 rounded-xl bg-surface-container-low px-4 py-3 text-sm"
                >
                  <input
                    type="radio"
                    name="report-answer"
                    checked={answer.agreed === value}
                    onChange={() => setAnswer({ ...answer, agreed: value })}
                    className="mt-0.5 h-5 w-5 flex-shrink-0 accent-primary"
                  />
                  {value ? "Yes, I agree with the report" : "No, I disagree with the report"}
                </label>
              ))}
              {answer.agreed === false && (
                <label className="block text-sm font-semibold">
                  What is wrong or missing?
                  <textarea
                    value={answer.reasons}
                    onChange={(event) => setAnswer({ ...answer, reasons: event.target.value })}
                    maxLength={MAX_REASONS}
                    rows={4}
                    className="mt-2 w-full rounded-xl bg-surface-container-low px-4 py-3 text-base font-normal"
                  />
                  <span className="font-normal text-on-surface-variant">
                    This is written on the report. You can still sign it.
                  </span>
                </label>
              )}
            </fieldset>
          )}
          <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-surface-container-low px-4 py-4 text-sm leading-relaxed">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(event) => setAgreed(event.target.checked)}
              className="mt-1 h-5 w-5 flex-shrink-0 accent-primary"
            />
            {asked ? REPORT_CONSENT : CONSENT_TEXT}
          </label>
          {alert}
          <button
            type="button"
            onClick={submit}
            disabled={!agreed || !answered || busy}
            className={`${primaryButton} w-full py-3.5`}
          >
            {busy ? "Saving your signature…" : "Agree and sign"}
          </button>
        </Sheet>
      )}
    </div>
  );
}

/** Makes the signature or initials once; later fields of the same kind reuse it. */
function AdoptSheet({
  mark,
  name: savedName,
  onClose,
  onAdopt,
}: {
  mark: Mark;
  name: string;
  onClose: () => void;
  onAdopt: (image: string, name: string) => void;
}) {
  const [name, setName] = useState(savedName);
  const [image, setImage] = useState<string | null>(null);

  return (
    <Sheet title={mark === "signature" ? "Add your signature" : "Add your initials"} onClose={onClose}>
      {mark === "signature" && (
        <label className="block text-sm font-semibold">
          Full legal name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
            autoComplete="name"
            className="mt-2 w-full rounded-xl bg-surface-container-low px-4 py-3 text-base font-normal"
          />
        </label>
      )}
      <SignatureInput
        label={`Your ${mark}`}
        typed={mark === "signature" ? name : initialsOf(name)}
        onChange={setImage}
      />
      <button
        type="button"
        onClick={() => onAdopt(image!, name.trim())}
        disabled={!image || !name.trim()}
        className={`${primaryButton} w-full py-3.5`}
      >
        {mark === "signature" ? "Use this signature" : "Use these initials"}
      </button>
    </Sheet>
  );
}

const position = (field: PlacedField) => ({
  left: `${field.x * 100}%`,
  top: `${field.y * 100}%`,
  width: `${field.w * 100}%`,
  height: `${field.h * 100}%`,
});

/** The tenant's tick or reasons, once chosen in the last step. */
function Answer({ field, answer }: { field: PlacedField; answer: ReportAnswer | null }) {
  if (!answer) return null;
  if (field.type === "reasons") {
    return (
      <span
        className="absolute overflow-hidden whitespace-pre-wrap p-[0.5%] text-[6px] leading-tight text-black sm:text-xs"
        style={position(field)}
      >
        {answer.reasons}
      </span>
    );
  }
  return answer.agreed === (field.type === "agree") ? (
    <span
      className="absolute flex items-center justify-center text-[9px] font-bold leading-none text-black sm:text-base"
      style={position(field)}
    >
      ✕
    </span>
  ) : null;
}

function EarlierMark({ field, marks }: { field: PlacedField; marks: EarlierMarks }) {
  if (field.type === "date") {
    return (
      <span
        className="absolute flex items-end whitespace-nowrap pb-[0.3%] text-[7px] text-black sm:text-[13px]"
        style={position(field)}
      >
        {marks.date}
      </span>
    );
  }
  if (field.type !== "signature" && field.type !== "initials") return <Answer field={field} answer={marks.answer} />;
  const image = marks[field.type];
  return (
    image && (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={image}
        alt={`Earlier signer's ${field.type}`}
        className="absolute object-contain object-left-bottom"
        style={position(field)}
      />
    )
  );
}

function Field({
  field,
  image,
  current,
  buttonRef,
  onPress,
}: {
  field: PlacedField;
  image: string | null;
  current: boolean;
  buttonRef: (element: HTMLButtonElement | null) => void;
  onPress: () => void;
}) {
  const style = position(field);
  if (field.type === "date") {
    return (
      <span
        className="absolute flex items-center overflow-hidden whitespace-nowrap rounded-sm bg-black/5 px-1 text-[9px] text-on-surface-variant sm:text-xs"
        style={style}
      >
        Date fills in itself
      </span>
    );
  }
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onPress}
      aria-label={image ? `Change your ${field.type}` : `${VERB[field.type as Mark]}, page ${field.page + 1}`}
      // The ::after makes small fields easier to tap on a phone.
      className={`absolute flex items-center justify-center rounded-sm after:absolute after:-inset-3 ${
        current ? "ring-4 ring-[#e8732c]/50" : ""
      }`}
      style={image ? style : { ...style, background: "#ffd9a8", border: "1.5px solid #e8732c", color: "#7a340a" }}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="h-full w-full object-contain object-left-bottom" />
      ) : (
        <span className="whitespace-nowrap text-[9px] font-bold sm:text-sm">
          {field.type === "signature" ? "Sign here" : "Initial"}
        </span>
      )}
    </button>
  );
}
