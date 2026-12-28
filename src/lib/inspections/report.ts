import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from "pdf-lib";
import { encodable, wrap } from "@/lib/pdf-signing/stamp";
import { ALBERTA_TIME, type FieldType, type PlacedField } from "@/lib/pdf-signing/types";
import { CONDITIONS, allPhotos, isIssue, type InspectionData } from "./types";

const PAGE = { width: 612, height: 792 };
const LEFT = 54;
const WIDTH = PAGE.width - 2 * LEFT;
const TOP = PAGE.height - 60;
const BOTTOM = 56;
const INK = rgb(0, 0, 0);
const SHADE = rgb(0.92, 0.92, 0.92);
const PAD = 4;

const longDate = (day: string) =>
  day ? new Date(`${day}T12:00:00Z`).toLocaleDateString("en-CA", { dateStyle: "long", timeZone: "UTC" }) : "not entered";

export interface ReportInput {
  premises: string;
  leaseStart: string;
  landlord: string;
  tenants: string[];
  data: InspectionData;
  /** Loads the small copy of a photo. */
  photo: (id: string) => Promise<Uint8Array>;
}

export interface Report {
  pdf: Uint8Array;
  landlordFields: PlacedField[];
  /** In the order of `tenants`. */
  tenantFields: PlacedField[][];
}

/** Draws the move-in inspection report and says where each person signs it. */
export async function buildInspectionPdf(input: ReportInput): Promise<Report> {
  const { data } = input;
  const doc = await PDFDocument.create();
  doc.setTitle(`Schedule C - Move-in inspection report - ${input.premises}`);
  const regular = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  let page = doc.addPage([PAGE.width, PAGE.height]);
  let y = TOP;

  function newPage() {
    page = doc.addPage([PAGE.width, PAGE.height]);
    y = TOP;
  }
  /** Starts a new page unless this much height is left. */
  const need = (height: number) => {
    if (y - height < BOTTOM) newPage();
  };
  function paragraph(
    text: string,
    { size = 10.5, font = regular, centre = false, after = 5, indent = 0 }: { size?: number; font?: PDFFont; centre?: boolean; after?: number; indent?: number } = {}
  ) {
    for (const line of wrap(text, font, size, WIDTH - indent)) {
      need(size * 1.3);
      y -= size * 1.3;
      const x = centre ? LEFT + (WIDTH - font.widthOfTextAtSize(line, size)) / 2 : LEFT + indent;
      page.drawText(line, { x, y, size, font, color: INK });
    }
    y -= after;
  }
  const heading = (text: string, keep = 60) => {
    need(keep);
    y -= 6;
    paragraph(text, { size: 11.5, font: bold, after: 7 });
  };

  /** Rows never split across pages; the header rows repeat on each new page. */
  function table(widths: number[], header: string[][], rows: string[][], boldFirst = false) {
    const size = 9.5;
    const leading = size * 1.22;
    const measure = (cells: string[], font: PDFFont) =>
      cells.map((cell, i) => {
        const cellWidth = cells.length === 1 ? WIDTH : widths[i] * WIDTH;
        return cell.split("\n").flatMap((part) => wrap(part, font, size, cellWidth - 2 * PAD));
      });
    const heightOf = (lines: string[][]) => Math.max(1, ...lines.map((l) => l.length)) * leading + 2 * PAD;
    function draw(cells: string[], head: boolean) {
      const lines = measure(cells, head ? bold : regular);
      const height = heightOf(lines);
      let x = LEFT;
      cells.forEach((_, i) => {
        const width = cells.length === 1 ? WIDTH : widths[i] * WIDTH;
        page.drawRectangle({
          x,
          y: y - height,
          width,
          height,
          borderColor: INK,
          borderWidth: 0.5,
          ...(head ? { color: SHADE } : {}),
        });
        lines[i].forEach((line, n) =>
          page.drawText(line, {
            x: x + PAD,
            y: y - PAD - (n + 0.8) * leading,
            size,
            font: head || (boldFirst && i === 0) ? bold : regular,
            color: INK,
          })
        );
        x += width;
      });
      y -= height;
    }
    const headHeight = header.reduce((sum, cells) => sum + heightOf(measure(cells, bold)), 0);
    const drawHeader = () => header.forEach((cells) => draw(cells, true));
    need(headHeight + (rows[0] ? heightOf(measure(rows[0], regular)) : 0));
    drawHeader();
    for (const row of rows) {
      if (y - heightOf(measure(row, regular)) < BOTTOM) {
        newPage();
        drawHeader();
      }
      draw(row, false);
    }
    y -= 10;
  }

  const numbered = new Map(allPhotos(data).map((photo, i) => [photo.id, i + 1]));
  const photosOf = (item: { photos: { id: string }[] }) =>
    item.photos.map((photo) => numbered.get(photo.id)).join(", ");

  paragraph("SCHEDULE C - MOVE-IN INSPECTION REPORT AND EXISTING DAMAGE", { size: 13.5, font: bold, centre: true, after: 2 });
  paragraph(`to the Residential Tenancy Agreement for the tenancy that began ${longDate(input.leaseStart)}`, { centre: true, after: 10 });
  table([0.27, 0.73], [], [
    ["Premises", input.premises],
    ["Landlord", input.landlord],
    [input.tenants.length > 1 ? "Tenants" : "Tenant", input.tenants.join(", ")],
    ["Inspection", `${longDate(data.date)}${data.time ? ` at ${data.time}` : ""}`],
    ["Tenant took possession", longDate(data.possessionDate)],
  ], true);

  heading("HOW THIS SCHEDULE WORKS");
  [
    "This report records the condition of the premises and furnishings at move-in. The parties inspect again within one week before or after move-out and compare the condition with this report.",
    "Damage, stains, wear and missing items recorded here are not charged to the Tenant.",
    "Photo numbers refer to the photos at the end of this report.",
  ].forEach((text, i) => paragraph(`${i + 1}. ${text}`, { after: 3 }));

  heading("PART 1 - KEYS AND REMOTES");
  table([0.5, 0.25, 0.25], [["Item", "Number given", "Works"]], data.keys.map((key) => [
    key.name,
    key.count === null ? "" : String(key.count),
    !key.count || key.works === null ? "" : key.works ? "Yes" : "No",
  ]));

  heading("PART 2 - CONDITION OF THE PREMISES AND FURNISHINGS", 110);
  for (const room of data.rooms) {
    if (!room.items.length) continue;
    table(
      [0.34, 0.17, 0.37, 0.12],
      [[room.name.toUpperCase()], ["Item", "Condition", "Existing damage or notes", "Photo no."]],
      room.items.map((item) => [
        item.name,
        item.condition ? CONDITIONS[item.condition] : "Not inspected",
        item.notes.trim(),
        photosOf(item),
      ])
    );
  }

  heading("PART 3 - EXISTING DAMAGE AT MOVE-IN", 110);
  const issues = data.rooms.flatMap((room) =>
    room.items.filter((item) => item.condition && isIssue(item)).map((item) => ({ room: room.name, item }))
  );
  if (issues.length) {
    table(
      [0.06, 0.29, 0.38, 0.1, 0.17],
      [["No.", "Room and item", "Condition and notes", "Photo no.", "Landlord will repair by"]],
      issues.map(({ room, item }, i) => [
        String(i + 1),
        `${room}: ${item.name}`,
        [CONDITIONS[item.condition!], item.notes.trim()].filter(Boolean).join(". "),
        photosOf(item),
        item.repairBy ? longDate(item.repairBy) : "",
      ])
    );
  } else {
    paragraph("None found.");
  }

  const place = (type: FieldType, x: number, bottom: number, width: number, height: number): PlacedField => ({
    type,
    page: doc.getPageCount() - 1,
    x: x / PAGE.width,
    y: (PAGE.height - bottom - height) / PAGE.height,
    w: width / PAGE.width,
    h: height / PAGE.height,
  });
  /** A line to sign on, with the name and date. */
  function signatureLine(label: string, name: string) {
    y -= 40;
    const dateX = LEFT + 330;
    for (const [from, to] of [[LEFT, LEFT + 300], [dateX, LEFT + WIDTH]]) {
      page.drawLine({ start: { x: from, y }, end: { x: to, y }, thickness: 0.7, color: INK });
    }
    const fields = [place("signature", LEFT, y + 1, 220, 38), place("date", dateX, y + 1, 150, 20)];
    const text = { y: y - 12, size: 9.5, font: regular, color: INK };
    page.drawText(encodable(`${label}: ${name}`, regular), { ...text, x: LEFT });
    page.drawText("Date", { ...text, x: dateX });
    y -= 26;
    return fields;
  }

  need(300);
  heading("PART 4 - STATEMENTS AND SIGNATURES");
  paragraph(
    data.vacant === null
      ? "Condition when inspected: not entered."
      : data.vacant
        ? "The premises were vacant when they were inspected."
        : "The premises were not vacant when they were inspected. The Landlord and Tenant, or their agents, agreed to inspect them while occupied.",
    { after: 10 }
  );
  paragraph("Landlord's statement", { font: bold, after: 2 });
  paragraph(
    `The inspection of the premises was conducted on ${longDate(data.date)} by ${data.landlordName.trim() || "(not entered)"} (landlord or landlord's agent) and by ${data.tenantName.trim() || "(not entered)"} (tenant or tenant's agent).`
  );
  const landlordFields = signatureLine("Signature of Landlord", input.landlord);

  const tenantFields = input.tenants.map((name) => {
    need(330);
    y -= 8;
    paragraph(`Tenant's statement${input.tenants.length > 1 ? `: ${name}` : ""} (one is marked)`, { font: bold, after: 4 });
    const fields: PlacedField[] = [];
    const option = (type: "agree" | "disagree", text: string) => {
      const box = 11;
      page.drawRectangle({ x: LEFT, y: y - 14, width: box, height: box, borderColor: INK, borderWidth: 0.8 });
      fields.push(place(type, LEFT, y - 14, box, box));
      paragraph(text, { indent: 20 });
    };
    option("agree", `I, ${name}, agree that this report fairly represents the condition of the premises.`);
    option("disagree", `I, ${name}, disagree that this report fairly represents the condition of the premises for the following reasons:`);
    const height = 130;
    page.drawRectangle({ x: LEFT + 20, y: y - height, width: WIDTH - 20, height, borderColor: INK, borderWidth: 0.5 });
    fields.push(place("reasons", LEFT + 20, y - height, WIDTH - 20, height));
    y -= height;
    return [...fields, ...signatureLine("Signature of Tenant", name)];
  });
  need(30);
  paragraph("The signed report is emailed to everyone who signs it as soon as the last person has signed.", { size: 9.5 });

  const photos = allPhotos(data);
  if (photos.length) {
    const images: PDFImage[] = [];
    // A few at a time: they are held in memory together only once embedded.
    for (let i = 0; i < photos.length; i += 8) {
      const loaded = await Promise.all(photos.slice(i, i + 8).map((photo) => input.photo(photo.id)));
      for (const bytes of loaded) images.push(await doc.embedJpg(bytes));
    }
    const cell = { width: (WIDTH - 18) / 2, height: 205 };
    photos.forEach((photo, i) => {
      const slot = i % 6;
      if (!slot) {
        newPage();
        paragraph(i ? "PHOTOS (CONTINUED)" : "PHOTOS", { size: 11.5, font: bold, after: 8 });
      }
      const x = LEFT + (slot % 2) * (cell.width + 18);
      const top = y - Math.floor(slot / 2) * (cell.height + 8);
      const size = images[i].scaleToFit(cell.width, cell.height - 34);
      page.drawImage(images[i], { x, y: top - size.height, ...size });
      const added = new Date(photo.addedAt).toLocaleString("en-CA", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: ALBERTA_TIME,
      });
      wrap(`Photo ${i + 1}. ${photo.room}: ${photo.item}. Added ${added}`, regular, 9, cell.width)
        .slice(0, 3)
        .forEach((line, n) =>
          page.drawText(line, { x, y: top - size.height - 11 - n * 10.5, size: 9, font: regular, color: INK })
        );
    });
  }

  const pages = doc.getPages();
  const footer = encodable(`Schedule C - Move-in inspection report - ${input.premises}`, regular);
  pages.forEach((each, i) => {
    each.drawText(footer, { x: LEFT, y: 32, size: 8.5, font: regular, color: INK });
    const count = `Page ${i + 1} of ${pages.length}`;
    each.drawText(count, {
      x: LEFT + WIDTH - regular.widthOfTextAtSize(count, 8.5),
      y: 32,
      size: 8.5,
      font: regular,
      color: INK,
    });
  });
  return { pdf: await doc.save(), landlordFields, tenantFields };
}
