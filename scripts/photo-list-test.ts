/**
 * Reading photos of printed class lists (no database needed):  npx tsx scripts/photo-list-test.ts
 * The four pictures are made up: printed pages with shadows, blur, noise and a crooked angle added
 * by a program. They are not photos from a real phone, so expect a real photo to do a little worse.
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { createWorker, PSM } from "tesseract.js";
import { cleanPage, slopeOf, studentsFrom, wordsOf, type Word } from "../src/lib/listPhoto";

const at = (name: string) => path.join(__dirname, "fixtures", name);
const NAMES = { easy: "flat and bright", caps: "capitals, some shadow", noruled: "no table lines, darker", hard: "crooked, dark and blurred" };

async function main() {
  const worker = await createWorker("eng", 1, { langPath: "node_modules/@tesseract.js-data/eng/4.0.0_best_int", cacheMethod: "none" });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  let right = 0, total = 0, silent = 0, lost = 0;
  for (const [file, label] of Object.entries(NAMES)) {
    // The same steps as readPhoto in the browser, with sharp in place of a canvas.
    let words: Word[] = [];
    let turn = 0;
    for (let pass = 0; pass < 2; pass++) {
      const turned = await sharp(at(`list-${file}.jpg`)).rotate(turn, { background: "#fff" }).toBuffer();
      const { data, info } = await sharp(turned).resize(2600, 2600, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const clean = cleanPage(data, info.width, info.height);
      const png = await sharp(Buffer.from(clean.data), { raw: { width: info.width, height: info.height, channels: 1 } }).png().toBuffer();
      words = wordsOf((await worker.recognize(png, {}, { blocks: true })).data.blocks);
      const slope = slopeOf(words);
      if (Math.abs(slope) <= 0.006) break;
      turn = (-Math.atan(slope) * 180) / Math.PI;
    }
    const { students } = studentsFrom(words);
    const truth = fs.readFileSync(at(`list-${file}.txt`), "utf8").trim().split("\n").map((l) => l.trim());
    const good = students.filter((s) => truth.includes(`${s.ref}|${s.name}`));
    const wrong = students.filter((s) => !truth.includes(`${s.ref}|${s.name}`));
    const unmarked = wrong.filter((s) => !s.unsure);
    console.log(`${label}: ${good.length} of ${truth.length} exactly right, ${wrong.length} wrong, ${unmarked.length} of those not marked for checking`, unmarked.map((s) => s.name));
    right += good.length;
    total += truth.length;
    silent += unmarked.length;
    lost += Math.max(0, truth.length - students.length);
  }
  await worker.terminate();
  const ok = right / total > 0.8 && silent === 0 && lost === 0;
  console.log(`${ok ? "PASS" : "FAIL"}  ${right} of ${total} exactly right (${Math.round((100 * right) / total)}%), ${silent} silent mistakes, ${lost} students missed`);
  process.exit(ok ? 0 : 1);
}
main();
