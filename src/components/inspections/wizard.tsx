"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Sheet } from "@/components/pdf-signing/sheet";
import { SignatureInput } from "@/components/pdf-signing/signature-input";
import {
  CONDITIONS,
  MAX_PHOTOS,
  allPhotos,
  isIssue,
  missingFrom,
  outsideWeek,
  type Condition,
  type InspectionData,
  type InspectionItem,
} from "@/lib/inspections/types";
import { isInstalledApp, openInViewer } from "@/lib/installed-app";
import { LANDLORD_REPORT_CONSENT } from "@/lib/pdf-signing/types";
import { preparePhoto } from "./photos";
import { useAutosave } from "./use-autosave";

const field = "mt-1 w-full rounded-xl bg-surface-container-low px-4 py-3 text-base font-normal";
const primary = "rounded-xl bg-primary px-6 py-3.5 font-bold text-on-primary disabled:opacity-50";
const secondary = "rounded-xl bg-surface-container-high px-4 py-3.5 font-bold text-on-surface disabled:opacity-50";
const textLink = "text-sm font-semibold text-primary underline disabled:opacity-50";

/** A photo on its way to the server, or one that didn't get there. */
interface Upload {
  key: string;
  itemId: string;
  file: File;
  url: string;
  error: string;
}

export function InspectionWizard({
  id,
  premises,
  landlord,
  tenants,
  initial,
}: {
  id: string;
  premises: string;
  landlord: string;
  tenants: { name: string; email: string }[];
  initial: InspectionData;
}) {
  const router = useRouter();
  const url = `/api/inspections/${id}`;
  const [data, setData] = useState(initial);
  const { state: saveState, problem, flush } = useAutosave(url, data);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [adding, setAdding] = useState(false);
  const [signing, setSigning] = useState(false);

  const items = useMemo(
    () => data.rooms.flatMap((room) => room.items.map((item) => ({ item, room }))),
    [data.rooms]
  );
  // "keys", an item's id, or "finish".
  const steps = ["keys", ...items.map(({ item }) => item.id), "finish"];
  const [step, setStep] = useState(() => {
    if (initial.keys.every((key) => key.count === null)) return "keys";
    return items.find(({ item }) => !item.condition)?.item.id ?? "finish";
  });
  const position = Math.max(0, steps.indexOf(step));
  const current = items.find(({ item }) => item.id === step);
  const done = items.filter(({ item }) => item.condition).length;
  const photoCount = allPhotos(data).length + uploads.length;

  const top = useRef<HTMLDivElement>(null);
  function go(to: string) {
    setStep(to);
    top.current?.scrollTo(0, 0);
  }

  function changeItem(itemId: string, change: (item: InspectionItem) => Partial<InspectionItem>) {
    setData((before) => ({
      ...before,
      rooms: before.rooms.map((room) => ({
        ...room,
        items: room.items.map((item) => (item.id === itemId ? { ...item, ...change(item) } : item)),
      })),
    }));
  }

  async function upload({ key, itemId, file }: Upload) {
    setUploads((all) => all.map((one) => (one.key === key ? { ...one, error: "" } : one)));
    try {
      const { full, small } = await preparePhoto(file);
      const form = new FormData();
      form.set("full", full, "full.jpg");
      form.set("small", small, "small.jpg");
      const response = await fetch(`${url}/photos`, { method: "POST", body: form }).catch(() => {
        throw new Error("No connection");
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "Not saved");
      changeItem(itemId, (item) => ({ photos: [...item.photos, result] }));
      setUploads((all) => all.filter((one) => one.key !== key));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Not saved";
      setUploads((all) => all.map((one) => (one.key === key ? { ...one, error: message } : one)));
    }
  }

  function addPhotos(itemId: string, files: FileList | null) {
    const fresh = Array.from(files ?? [])
      .slice(0, MAX_PHOTOS - photoCount)
      .map((file) => ({ key: crypto.randomUUID(), itemId, file, url: URL.createObjectURL(file), error: "" }));
    setUploads((all) => [...all, ...fresh]);
    fresh.forEach(upload);
  }

  return (
    <div ref={top} className="fixed inset-0 z-[60] overflow-y-auto bg-surface">
      <header className="sticky top-0 z-10 bg-surface-container-lowest px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] shadow-ambient-sm">
        <div className="mx-auto max-w-xl space-y-2">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              className={textLink}
              onClick={async () => {
                if (await flush()) {
                  router.push("/admin/inspections");
                  router.refresh();
                }
              }}
            >
              Save and close
            </button>
            <p
              role="status"
              className={`text-xs font-semibold ${saveState === "failed" ? "text-error" : "text-on-surface-variant"}`}
            >
              {saveState === "saved" ? "Saved" : saveState === "saving" ? "Saving…" : `${problem}. Trying again…`}
            </p>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-container-high">
            <div className="h-full bg-primary" style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} />
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-on-surface-variant">
            <span className="whitespace-nowrap">
              {done} of {items.length} done
            </span>
            <select
              aria-label="Go to"
              value={current ? current.room.id : step}
              onChange={(event) => {
                const room = data.rooms.find((one) => one.id === event.target.value);
                go(room ? (room.items.find((item) => !item.condition) ?? room.items[0]).id : event.target.value);
              }}
              className="min-w-0 flex-1 rounded-lg bg-surface-container-low px-3 py-2 text-sm font-bold text-on-surface"
            >
              <option value="keys">Keys and remotes</option>
              {data.rooms
                .filter((room) => room.items.length)
                .map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name} ({room.items.filter((item) => item.condition).length}/{room.items.length})
                  </option>
                ))}
              <option value="finish">Review and sign</option>
            </select>
          </label>
        </div>
      </header>

      <main className="mx-auto max-w-xl space-y-6 px-4 pb-32 pt-6">
        {step === "keys" && <Keys data={data} onChange={(keys) => setData({ ...data, keys })} />}
        {current && (
          <ItemStep
            key={current.item.id}
            inspectionUrl={url}
            room={current.room.name}
            place={`${current.room.items.indexOf(current.item) + 1} of ${current.room.items.length}`}
            item={current.item}
            uploads={uploads.filter((one) => one.itemId === current.item.id)}
            photosLeft={MAX_PHOTOS - photoCount}
            onChange={(change) => changeItem(current.item.id, () => change)}
            onPhotos={(files) => addPhotos(current.item.id, files)}
            onRetry={upload}
            onDrop={(key) => setUploads(uploads.filter((one) => one.key !== key))}
            onAdd={() => setAdding(true)}
            onRemove={() => {
              go(steps[position + 1]);
              setData({
                ...data,
                rooms: data.rooms.map((room) => ({
                  ...room,
                  items: room.items.filter((item) => item.id !== current.item.id),
                })),
              });
            }}
            onSkipRoom={() => {
              const last = current.room.items[current.room.items.length - 1].id;
              setData({
                ...data,
                rooms: data.rooms.map((room) =>
                  room.id !== current.room.id
                    ? room
                    : {
                        ...room,
                        items: room.items.map((item) => (item.condition ? item : { ...item, condition: "na" as const })),
                      }
                ),
              });
              go(steps[steps.indexOf(last) + 1]);
            }}
          />
        )}
        {step === "finish" && (
          <Finish
            data={data}
            premises={premises}
            tenants={tenants}
            uploading={uploads.length}
            onChange={(change) => setData({ ...data, ...change })}
            onGo={go}
            onUploads={() => go(uploads[0].itemId)}
            onPreview={async () => {
              if (isInstalledApp()) {
                if (await flush()) openInViewer(`${url}/pdf`);
                return;
              }
              // Opened first: phones block a window that opens after a wait.
              const preview = window.open("", "_blank");
              if (await flush()) {
                if (preview) preview.location.href = `${url}/pdf`;
                else window.location.href = `${url}/pdf`;
              } else preview?.close();
            }}
            onSign={() => setSigning(true)}
          />
        )}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 bg-surface-container-lowest px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 shadow-[0_-4px_20px_rgba(0,0,0,0.12)]">
        <div className="mx-auto flex max-w-xl gap-3">
          <button type="button" className={secondary} disabled={!position} onClick={() => go(steps[position - 1])}>
            Back
          </button>
          {step !== "finish" && (
            <button type="button" className={`${primary} flex-1`} onClick={() => go(steps[position + 1])}>
              {current && !current.item.condition ? "Skip for now" : "Next"}
            </button>
          )}
        </div>
      </nav>

      {adding && current && (
        <AddItem
          rooms={data.rooms}
          roomId={current.room.id}
          onClose={() => setAdding(false)}
          onAdd={(name, roomId, newRoom) => {
            const item: InspectionItem = {
              id: crypto.randomUUID(),
              name,
              condition: null,
              notes: "",
              repairBy: "",
              photos: [],
            };
            setData({
              ...data,
              rooms: newRoom
                ? [...data.rooms, { id: crypto.randomUUID(), name: newRoom, items: [item] }]
                : data.rooms.map((room) => (room.id === roomId ? { ...room, items: [...room.items, item] } : room)),
            });
            setAdding(false);
            go(item.id);
          }}
        />
      )}
      {signing && (
        <SignAndSend
          url={url}
          landlord={landlord}
          tenants={tenants}
          flush={flush}
          onClose={() => setSigning(false)}
        />
      )}
    </div>
  );
}

function Keys({ data, onChange }: { data: InspectionData; onChange: (keys: InspectionData["keys"]) => void }) {
  const { keys } = data;
  const change = (id: string, part: Partial<(typeof keys)[number]>) =>
    onChange(keys.map((key) => (key.id === id ? { ...key, ...part } : key)));
  return (
    <>
      <div>
        <h1 className="font-headline text-2xl font-extrabold text-primary">Keys and remotes</h1>
        <p className="text-sm text-on-surface-variant">How many did you hand over? Try each one first.</p>
      </div>
      {keys.map((key) => (
        <fieldset key={key.id} className="space-y-3 rounded-2xl bg-surface-container-lowest p-5 shadow-ambient-sm">
          <legend className="sr-only">{key.name || "New key"}</legend>
          <input
            aria-label="Name"
            value={key.name}
            maxLength={80}
            placeholder="Such as mailbox key"
            onChange={(event) => change(key.id, { name: event.target.value })}
            className="w-full bg-transparent text-lg font-bold"
          />
          <div className="flex flex-wrap items-center gap-2">
            {[0, 1, 2, 3, 4].map((count) => (
              <Choice key={count} on={key.count === count} onClick={() => change(key.id, { count })}>
                {count}
              </Choice>
            ))}
            {!!key.count && (
              <span className="flex items-center gap-2 pl-2">
                <Choice on={key.works === true} onClick={() => change(key.id, { works: true })}>
                  Works
                </Choice>
                <Choice on={key.works === false} onClick={() => change(key.id, { works: false })}>
                  Doesn&apos;t work
                </Choice>
              </span>
            )}
          </div>
        </fieldset>
      ))}
      {keys.length < 20 && (
        <button
          type="button"
          className={textLink}
          onClick={() => onChange([...keys, { id: crypto.randomUUID(), name: "", count: null, works: null }])}
        >
          Add another key
        </button>
      )}
    </>
  );
}

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`min-h-12 min-w-12 rounded-xl px-4 text-sm font-bold ${
        on ? "bg-primary text-on-primary" : "bg-surface-container-high text-on-surface"
      }`}
    >
      {children}
    </button>
  );
}

function ItemStep({
  inspectionUrl,
  room,
  place,
  item,
  uploads,
  photosLeft,
  onChange,
  onPhotos,
  onRetry,
  onDrop,
  onAdd,
  onRemove,
  onSkipRoom,
}: {
  inspectionUrl: string;
  room: string;
  place: string;
  item: InspectionItem;
  uploads: Upload[];
  photosLeft: number;
  onChange: (change: Partial<InspectionItem>) => void;
  onPhotos: (files: FileList | null) => void;
  onRetry: (upload: Upload) => void;
  onDrop: (key: string) => void;
  onAdd: () => void;
  onRemove: () => void;
  onSkipRoom: () => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState(false);
  const canRepair = item.condition && !["good", "worn", "na"].includes(item.condition);
  const picker = (event: React.ChangeEvent<HTMLInputElement>) => {
    onPhotos(event.target.files);
    event.target.value = ""; // so the same photo can be chosen again
  };
  return (
    <>
      <div>
        <p className="text-sm font-semibold text-on-surface-variant">
          {room}, {place}
        </p>
        <h1 className="font-headline text-2xl font-extrabold text-primary">{item.name}</h1>
      </div>

      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Condition">
        {(Object.entries(CONDITIONS) as [Condition, string][]).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={item.condition === value}
            onClick={() => onChange({ condition: value, ...(["good", "worn", "na"].includes(value) ? { repairBy: "" } : {}) })}
            className={`min-h-14 rounded-xl px-3 text-base font-bold ${value === "good" ? "col-span-2" : ""} ${
              item.condition === value
                ? "bg-primary text-on-primary"
                : "bg-surface-container-lowest text-on-surface shadow-ambient-sm"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <section className="space-y-3" aria-label="Photos">
        <div className="flex gap-2">
          <button
            type="button"
            disabled={photosLeft <= 0}
            onClick={() => camera.current!.click()}
            className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-xl bg-secondary-fixed font-bold text-on-secondary-fixed disabled:opacity-50"
          >
            <span className="material-symbols-outlined" aria-hidden>
              photo_camera
            </span>
            Take a photo
          </button>
          <button
            type="button"
            disabled={photosLeft <= 0}
            onClick={() => library.current!.click()}
            className={secondary}
          >
            Choose photos
          </button>
        </div>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={picker} data-testid="camera" />
        <input ref={library} type="file" accept="image/*" multiple hidden onChange={picker} data-testid="library" />
        {photosLeft <= 10 && (
          <p className="text-sm text-on-surface-variant">
            {photosLeft > 0 ? `Room for ${photosLeft} more photos in this report.` : `This report has the most photos it can hold (${MAX_PHOTOS}).`}
          </p>
        )}
        {(item.photos.length > 0 || uploads.length > 0) && (
          <ul className="grid grid-cols-3 gap-2">
            {item.photos.map((photo, i) => (
              <li key={photo.id} className="space-y-1 text-center">
                <a href={`${inspectionUrl}/photos/${photo.id}?size=full`} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`${inspectionUrl}/photos/${photo.id}`}
                    alt={`Photo ${i + 1} of ${item.name}`}
                    className="aspect-square w-full rounded-xl object-cover"
                  />
                </a>
                <button
                  type="button"
                  className={textLink}
                  onClick={() => onChange({ photos: item.photos.filter((one) => one.id !== photo.id) })}
                >
                  Remove
                </button>
              </li>
            ))}
            {uploads.map((upload) => (
              <li key={upload.key} className="space-y-1 text-center text-xs">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={upload.url} alt="" className="aspect-square w-full rounded-xl object-cover opacity-50" />
                {upload.error ? (
                  <>
                    <span className="block text-error">{upload.error}</span>
                    <button type="button" className={textLink} onClick={() => onRetry(upload)}>
                      Try again
                    </button>{" "}
                    <button type="button" className={textLink} onClick={() => onDrop(upload.key)}>
                      Remove
                    </button>
                  </>
                ) : (
                  <span role="status">Saving…</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <label className="block text-sm font-semibold">
        Notes
        <textarea
          value={item.notes}
          maxLength={600}
          rows={3}
          placeholder="Each mark, stain, crack or chip, with its place and size"
          onChange={(event) => onChange({ notes: event.target.value })}
          className={field}
        />
      </label>
      {canRepair && (
        <label className="block text-sm font-semibold">
          You will fix it by (optional)
          <input
            type="date"
            value={item.repairBy}
            onChange={(event) => onChange({ repairBy: event.target.value })}
            className={field}
          />
        </label>
      )}

      <div className="flex flex-wrap gap-x-5 gap-y-3 border-t border-black/10 pt-4">
        <button type="button" className={textLink} onClick={onAdd}>
          Add an item
        </button>
        <button type="button" className={textLink} onClick={onSkipRoom}>
          Rest of {room} doesn&apos;t apply
        </button>
        <button type="button" className={textLink} onClick={() => (removing ? onRemove() : setRemoving(true))}>
          {removing ? "Yes, remove this item" : "Remove this item"}
        </button>
      </div>
    </>
  );
}

function AddItem({
  rooms,
  roomId,
  onClose,
  onAdd,
}: {
  rooms: InspectionData["rooms"];
  roomId: string;
  onClose: () => void;
  onAdd: (name: string, roomId: string, newRoom: string) => void;
}) {
  const [name, setName] = useState("");
  const [room, setRoom] = useState(roomId);
  const [newRoom, setNewRoom] = useState("");
  const ready = name.trim() && (room || newRoom.trim());
  return (
    <Sheet title="Add an item" onClose={onClose}>
      <label className="block text-sm font-semibold">
        Item
        <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} className={field} />
      </label>
      <label className="block text-sm font-semibold">
        Room
        <select value={room} onChange={(event) => setRoom(event.target.value)} className={field}>
          {rooms.map((one) => (
            <option key={one.id} value={one.id}>
              {one.name}
            </option>
          ))}
          <option value="">A new room</option>
        </select>
      </label>
      {!room && (
        <label className="block text-sm font-semibold">
          New room&apos;s name
          <input value={newRoom} maxLength={60} onChange={(event) => setNewRoom(event.target.value)} className={field} />
        </label>
      )}
      <button
        type="button"
        disabled={!ready}
        onClick={() => onAdd(name.trim(), room, room ? "" : newRoom.trim())}
        className={`${primary} w-full`}
      >
        Add
      </button>
    </Sheet>
  );
}

function Finish({
  data,
  premises,
  tenants,
  uploading,
  onChange,
  onGo,
  onUploads,
  onPreview,
  onSign,
}: {
  data: InspectionData;
  premises: string;
  tenants: { name: string; email: string }[];
  uploading: number;
  onChange: (change: Partial<InspectionData>) => void;
  onGo: (step: string) => void;
  onUploads: () => void;
  onPreview: () => void;
  onSign: () => void;
}) {
  const everything = data.rooms.flatMap((room) => room.items.map((item) => ({ room: room.name, item })));
  const open = everything.filter(({ item }) => !item.condition);
  const issues = everything.filter(({ item }) => item.condition && isIssue(item));
  const missing = missingFrom(data);
  if (!tenants.length) missing.push("Add the tenant to this lease");
  const list = (rows: typeof everything) => (
    <ul className="mt-2 divide-y divide-black/10">
      {rows.map(({ room, item }) => (
        <li key={item.id}>
          <button type="button" onClick={() => onGo(item.id)} className="w-full py-2.5 text-left text-sm">
            <span className="font-semibold">
              {room}: {item.name}
            </span>
            {item.condition && (
              <span className="block text-on-surface-variant">
                {[CONDITIONS[item.condition], item.notes].filter(Boolean).join(". ")}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
  const card = "rounded-2xl bg-surface-container-lowest p-5 shadow-ambient-sm";
  return (
    <>
      <div>
        <h1 className="font-headline text-2xl font-extrabold text-primary">Review and sign</h1>
        <p className="text-sm text-on-surface-variant">{premises}</p>
      </div>
      {open.length > 0 && (
        <details className={card} open={open.length <= 8}>
          <summary className="font-bold">Not checked yet ({open.length})</summary>
          {list(open)}
        </details>
      )}
      <section className={card}>
        <h2 className="font-bold">Existing damage and notes ({issues.length})</h2>
        {issues.length ? list(issues) : <p className="mt-1 text-sm">None so far.</p>}
      </section>
      <section className={`${card} space-y-4`}>
        <h2 className="font-bold">About the inspection</h2>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-semibold">
            Date
            <input type="date" value={data.date} onChange={(e) => onChange({ date: e.target.value })} className={field} />
          </label>
          <label className="text-sm font-semibold">
            Time
            <input type="time" value={data.time} onChange={(e) => onChange({ time: e.target.value.slice(0, 5) })} className={field} />
          </label>
        </div>
        <label className="block text-sm font-semibold">
          Tenant took possession (got the keys)
          <input
            type="date"
            value={data.possessionDate}
            onChange={(e) => onChange({ possessionDate: e.target.value })}
            className={field}
          />
        </label>
        {outsideWeek(data) && (
          <p className="rounded-xl bg-error-container px-4 py-3 text-sm text-on-error-container">
            Alberta asks for this inspection within one week before or after the tenant takes possession. These dates
            are further apart.
          </p>
        )}
        <label className="block text-sm font-semibold">
          Landlord or agent who was there
          <input
            value={data.landlordName}
            maxLength={120}
            onChange={(e) => onChange({ landlordName: e.target.value })}
            className={field}
          />
        </label>
        <label className="block text-sm font-semibold">
          Tenant or agent who was there
          <input
            value={data.tenantName}
            maxLength={120}
            onChange={(e) => onChange({ tenantName: e.target.value })}
            className={field}
          />
        </label>
        <div role="group" aria-label="Was the home vacant?" className="space-y-2">
          <p className="text-sm font-semibold">Was the home vacant?</p>
          <div className="flex gap-2">
            <Choice on={data.vacant === true} onClick={() => onChange({ vacant: true })}>
              Yes, empty
            </Choice>
            <Choice on={data.vacant === false} onClick={() => onChange({ vacant: false })}>
              No, already moved in
            </Choice>
          </div>
          {data.vacant === false && (
            <p className="text-sm text-on-surface-variant">
              The report will say you both agreed to inspect it while occupied.
            </p>
          )}
        </div>
        <p className="text-sm text-on-surface-variant">
          If the tenant didn&apos;t come or won&apos;t sign, use the paper form. It has the statements for that.
        </p>
      </section>
      <div className="space-y-3">
        {(missing.length > 0 || uploading > 0) && (
          <ul className="list-disc space-y-1 rounded-2xl bg-surface-container-high px-5 py-4 pl-9 text-sm">
            {missing.map((text) => (
              <li key={text}>{text}</li>
            ))}
            {uploading > 0 && (
              <li>
                <button type="button" className={textLink} onClick={onUploads}>
                  {uploading} {uploading === 1 ? "photo isn't" : "photos aren't"} saved yet
                </button>
              </li>
            )}
          </ul>
        )}
        <button type="button" onClick={onPreview} className={`${secondary} w-full`}>
          Preview the PDF
        </button>
        <button
          type="button"
          onClick={onSign}
          disabled={missing.length > 0 || uploading > 0}
          className={`${primary} w-full`}
        >
          Sign and send to {tenants.map((tenant) => tenant.name).join(" and ") || "the tenant"}
        </button>
      </div>
    </>
  );
}

function SignAndSend({
  url,
  landlord,
  tenants,
  flush,
  onClose,
}: {
  url: string;
  landlord: string;
  tenants: { name: string; email: string }[];
  flush: () => Promise<boolean>;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(landlord);
  const [image, setImage] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function send() {
    setBusy(true);
    setError("");
    try {
      if (!(await flush())) throw new Error("Your last changes aren't saved yet. Check your connection and try again.");
      const response = await fetch(`${url}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), image, agreed }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "The report could not be sent. Reload the page to check.");
      // The page now shows who has signed, and any email problem.
      router.refresh();
    } catch (problem) {
      if (!mounted.current) return;
      setError(problem instanceof Error ? problem.message : "The report could not be sent.");
      setBusy(false);
    }
  }

  return (
    <Sheet title="Sign and send" onClose={() => !busy && onClose()}>
      <label className="block text-sm font-semibold">
        Full legal name
        <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} className={field} />
      </label>
      <SignatureInput label="Your signature" typed={name} onChange={setImage} />
      <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-surface-container-low px-4 py-4 text-sm leading-relaxed">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(event) => setAgreed(event.target.checked)}
          className="mt-1 h-5 w-5 flex-shrink-0 accent-primary"
        />
        {LANDLORD_REPORT_CONSENT}
      </label>
      {error && (
        <p role="alert" className="rounded-xl bg-error-container px-4 py-3 text-sm text-on-error-container">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={send}
        disabled={!image || !name.trim() || !agreed || busy}
        className={`${primary} w-full`}
      >
        {busy ? "Sending…" : "Sign and send"}
      </button>
      <p className="text-sm text-on-surface-variant">
        This emails {tenants[0]?.name} at {tenants[0]?.email} now. You both get the signed PDF once{" "}
        {tenants.length > 1 ? "every tenant has" : "they have"} signed.
      </p>
    </Sheet>
  );
}
