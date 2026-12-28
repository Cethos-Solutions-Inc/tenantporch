// Serves pdf.js from /pdfjs instead of bundling it: Next 14's webpack cannot
// process the pdf.js module build. Runs before `dev` and `build`.
import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("public/pdfjs", { recursive: true });
for (const file of ["pdf.min.mjs", "pdf.worker.min.mjs"]) {
  copyFileSync(`node_modules/pdfjs-dist/legacy/build/${file}`, `public/pdfjs/${file}`);
}
