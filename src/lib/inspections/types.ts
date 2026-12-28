import { z } from "zod";

export const CONDITIONS = {
  good: "Good",
  worn: "Worn",
  damaged: "Damaged",
  cleaning: "Needs cleaning",
  repair: "Needs repair",
  missing: "Missing",
  na: "Not applicable",
} as const;
export type Condition = keyof typeof CONDITIONS;

/** Keeps the finished PDF, photos included, under Vercel's 4.5 MB response limit. */
export const MAX_PHOTOS = 45;
export const MAX_SMALL_PHOTO_BYTES = 75_000;
export const MAX_FULL_PHOTO_BYTES = 3 * 1024 * 1024;

const text = (max: number) => z.string().max(max);
const day = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/);

const itemSchema = z.object({
  id: z.uuid(),
  name: text(120),
  condition: z.enum(Object.keys(CONDITIONS) as [Condition, ...Condition[]]).nullable(),
  notes: text(600),
  /** The date the landlord promised to fix it by, or "". */
  repairBy: day,
  photos: z.array(z.object({ id: z.uuid(), addedAt: z.iso.datetime() })),
});

export const inspectionSchema = z
  .object({
    date: day,
    time: z.string().regex(/^(\d{2}:\d{2})?$/),
    possessionDate: day,
    landlordName: text(120),
    tenantName: text(120),
    vacant: z.boolean().nullable(),
    keys: z
      .array(
        z.object({
          id: z.uuid(),
          name: text(80),
          count: z.number().int().min(0).max(50).nullable(),
          works: z.boolean().nullable(),
        })
      )
      .max(20),
    rooms: z
      .array(z.object({ id: z.uuid(), name: text(60), items: z.array(itemSchema).max(60) }))
      .max(40),
  })
  .refine((data) => allPhotos(data).length <= MAX_PHOTOS, `At most ${MAX_PHOTOS} photos fit in one report`);

export type InspectionData = z.infer<typeof inspectionSchema>;
export type InspectionItem = z.infer<typeof itemSchema>;

export const allPhotos = (data: { rooms: { name: string; items: InspectionItem[] }[] }) =>
  data.rooms.flatMap((room) =>
    room.items.flatMap((item) => item.photos.map((photo) => ({ ...photo, room: room.name, item: item.name })))
  );

/** Anything the parties should see again in the list of existing damage. */
export const isIssue = (item: InspectionItem) =>
  item.condition !== "na" && (item.condition !== "good" || !!item.notes.trim());

/** What still has to be filled in before the report can be signed. */
export function missingFrom(data: InspectionData) {
  const missing: string[] = [];
  const open = data.rooms.flatMap((room) => room.items).filter((item) => !item.condition).length;
  if (open) missing.push(`${open} ${open === 1 ? "item has" : "items have"} no condition yet`);
  if (data.keys.some((key) => key.count === null || (key.count > 0 && key.works === null)))
    missing.push("Say how many of each key were given, and whether they work");
  if (data.keys.some((key) => !key.name.trim())) missing.push("Name every key you added");
  if (!data.date || !data.time) missing.push("Enter the inspection date and time");
  if (!data.possessionDate) missing.push("Enter the date the tenant moved in");
  if (!data.landlordName.trim() || !data.tenantName.trim()) missing.push("Enter who did the inspection");
  if (data.vacant === null) missing.push("Say whether the home was vacant");
  return missing;
}

/** Alberta wants the inspection within one week before or after the tenant takes possession. */
export function outsideWeek(data: Pick<InspectionData, "date" | "possessionDate">) {
  if (!data.date || !data.possessionDate) return false;
  return Math.abs(Date.parse(data.date) - Date.parse(data.possessionDate)) > 7 * 86_400_000;
}
