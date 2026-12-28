import { MAX_SMALL_PHOTO_BYTES } from "@/lib/inspections/types";

const blobOf = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error())), "image/jpeg", quality)
  );

async function shrink(image: HTMLImageElement, edge: number, maxBytes: number) {
  for (let size = edge; ; size *= 0.8) {
    const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.65, 0.5]) {
      const blob = await blobOf(canvas, quality);
      if (blob.size <= maxBytes || size < 100) return blob;
    }
  }
}

/** A clear copy to keep and a small one for the PDF. Both are JPEG and upright. */
export async function preparePhoto(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return {
      full: await shrink(image, 2000, 1_500_000),
      small: await shrink(image, 900, MAX_SMALL_PHOTO_BYTES),
    };
  } catch {
    throw new Error("That photo could not be read. Try taking it again.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
