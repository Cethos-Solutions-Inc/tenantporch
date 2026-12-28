import { randomUUID } from "crypto";
import type { InspectionData, InspectionItem } from "./types";

const BEDROOM = [
  "Walls, trim and ceiling",
  "Floor",
  "Door and closet",
  "Windows, screens and blinds",
  "Lights, switches and outlets",
];
const BATHROOM = [
  "Walls, trim and ceiling",
  "Floor",
  "Door and lock",
  "Toilet",
  "Tub or shower, tiles and caulking",
  "Sink, vanity, taps and mirror",
  "Fan, lights and outlets",
];

const rooms = (bedrooms: number): [string, string[]][] => [
  ["Entrance and hallway", ["Front door, frame and lock", "Walls, trim and ceiling", "Floor", "Closet and doors", "Lights, switches and outlets"]],
  ["Living room", ["Walls, trim and ceiling", "Floor", "Windows, screens and blinds", "Lights, switches and outlets"]],
  ["Dining area", ["Walls, trim and ceiling", "Floor", "Windows, screens and blinds", "Lights, switches and outlets"]],
  ["Kitchen", ["Walls, trim and ceiling", "Floor", "Cupboards and drawers", "Counters and backsplash", "Sink and taps", "Lights, switches and outlets"]],
  ...Array.from({ length: bedrooms }, (_, i): [string, string[]] => [`Bedroom ${i + 1}`, BEDROOM]),
  ["Bathroom 1", BATHROOM],
  ["Bathroom 2", BATHROOM],
  ["Laundry", ["Walls and floor"]],
  ["Garage and outside", ["Garage door and opener", "Garage walls and floor", "Garage entrance door and lock", "Driveway, steps and walkway"]],
  ["Whole unit", ["Smoke detectors (test each)", "Carbon monoxide detectors (test each)", "Thermostat and heating", "Hot water", "Signs of leaks, mould or pests"]],
];

/** Listed when the property has no inventory for the room. */
const APPLIANCES: Record<string, string[]> = {
  Kitchen: ["Refrigerator", "Stove and oven", "Range hood", "Dishwasher", "Microwave"],
  Laundry: ["Washer", "Dryer and lint trap"],
};

/** Inventory room names that differ from the ones above. */
const ALIASES: Record<string, string> = {
  bathroom: "bathroom 1",
  "laundry / utility": "laundry",
  "other / property": "whole unit",
};

/** Already covered item by item in the rooms above. */
const COVERED = /detector|window blinds/i;

const newItem = (name: string): InspectionItem => ({
  id: randomUUID(),
  name: name.slice(0, 120),
  condition: null,
  notes: "",
  repairBy: "",
  photos: [],
});

/** A blank report. Conditions are never filled in ahead of the walk-through. */
export function blankInspection(input: {
  inventory: { item_name: string; quantity: number | null; room: string | null }[];
  date: string;
  possessionDate: string;
  landlordName: string;
  tenantName: string;
}): InspectionData {
  const bedrooms = Math.max(
    1,
    ...input.inventory.map((row) => Number(/^bedroom (\d)$/i.exec(row.room ?? "")?.[1] ?? 0))
  );
  const result = rooms(bedrooms).map(([name, items]) => ({
    id: randomUUID() as string,
    name,
    items: items.map(newItem),
  }));
  const stocked = new Set<string>();
  for (const row of input.inventory) {
    if (COVERED.test(row.item_name)) continue;
    const wanted = (row.room ?? "Whole unit").trim();
    const key = ALIASES[wanted.toLowerCase()] ?? wanted.toLowerCase();
    let room = result.find((r) => r.name.toLowerCase() === key);
    if (!room) {
      room = { id: randomUUID(), name: wanted.slice(0, 60), items: [] };
      result.push(room);
    }
    stocked.add(room.name);
    room.items.push(newItem(`${row.item_name.slice(0, 110)} (${row.quantity ?? 1})`));
  }
  for (const room of result) {
    if (!stocked.has(room.name)) room.items.push(...(APPLIANCES[room.name] ?? []).map(newItem));
  }
  return {
    date: input.date,
    time: "",
    possessionDate: input.possessionDate,
    landlordName: input.landlordName,
    tenantName: input.tenantName,
    vacant: null,
    keys: ["Front door key", "Garage entrance door key", "Garage remote"].map((name) => ({
      id: randomUUID(),
      name,
      count: null,
      works: null,
    })),
    rooms: result,
  };
}
