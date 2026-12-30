/**
 * Puts the text reader for photos of class lists (Tesseract, Apache-2.0) into public/ocr, so it
 * loads from this site and never from someone else's. Runs by itself after npm install.
 */
import fs from "node:fs";

const to = "public/ocr";
const core = "node_modules/tesseract.js-core";
const files = [
  "node_modules/tesseract.js/dist/worker.min.js",
  "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
  ...["", "-simd", "-relaxedsimd"].map((kind) => `${core}/tesseract-core${kind}-lstm.wasm.js`),
];
fs.mkdirSync(to, { recursive: true });
for (const f of files) fs.copyFileSync(f, `${to}/${f.split("/").pop()}`);
