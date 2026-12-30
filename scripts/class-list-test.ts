/**
 * Reading class lists (no database needed):  npx tsx scripts/class-list-test.ts
 * The files in scripts/fixtures are made up, but shaped like the ones schools keep.
 */
import fs from "node:fs";
import path from "node:path";
import { classIn, findStudents, levelOf, nameCase, readCsv, readFile, type Student } from "../src/lib/classList";

let failed = 0;
const check = (name: string, ok: boolean, extra: unknown = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || extra === "" ? "" : `  ${JSON.stringify(extra)}`}`);
  if (!ok) failed++;
};
const open = (name: string) => {
  const bytes = fs.readFileSync(path.join(__dirname, "fixtures", name));
  return readFile({ name, size: bytes.length, arrayBuffer: async () => new Uint8Array(bytes).buffer });
};
const classes = (s: Student[]) => [...new Set(s.map((x) => x.group))].join("; ");
const reason = (p: Promise<unknown>) => p.then(() => "read", (e) => e.reason);
const file = (name: string, bytes: Uint8Array<ArrayBuffer>) => ({ name, size: bytes.length, arrayBuffer: async () => bytes.buffer });

async function main() {
  const school = await open("whole-school.xlsx");
  check("a workbook with one sheet per class: every student", school.students.length === 120, school.students.length);
  check("the class comes from the title above each list", classes(school.students) === "Form 2 East; Form 2 West; Form 3 East; Form 3 West; Form 4 East; Form 4 West", classes(school.students));
  check("names in capitals are made readable", school.students[0].name === "Achieng Otieno" && school.students.some((s) => s.name.endsWith("O'Kwach")) && school.students.some((s) => s.name.endsWith("Ole-Saitoti")), school.students.slice(0, 9));
  check("the admission number is used, not the row number", school.students[0].ref === "4000" && school.students[119].ref === "4119");
  check("totals and signatures are not students", school.skipped === 12 && !school.students.some((s) => /total|teacher/i.test(s.name)), school.skipped);
  check("hidden sheets are left out", !school.students.some((s) => s.name === "Hidden Person"));
  check("marks and parents' phone numbers are not kept", !/0700000000|"3\d\d"/.test(JSON.stringify(school.students)) && school.students.every((s) => Object.keys(s).join() === "name,ref,group"));

  const split = await open("one-sheet.xlsx");
  check("split names are joined, first name first", split.students[0].name === "Achiéng W. Otieno", split.students[0]);
  check("form and stream columns are joined", classes(split.students) === "Form 2 South; Form 2 North; Form 10 South; Form 10 North", classes(split.students));
  check("special characters survive", split.students[1].name === "Tom & <Jerry> W. Kiptoo", split.students[1]);

  const bare = await open("Grade_10_Blue.xlsx");
  check("a list with no headings, class in the file name", bare.students.length === 6 && classes(bare.students) === "Grade 10 Blue" && bare.students[0].ref === "5120", bare.students[0]);

  const csv = await open("semicolons.csv");
  check("a CSV with semicolons, quotes and old Windows letters", csv.students.length === 4 && csv.students[0].name === "Otieno Achieng" && csv.students[1].name.startsWith("Zoë"), csv.students);
  check("two students with one name are kept apart by number", csv.students.filter((s) => s.name === "Brian Kiptoo").map((s) => s.ref).join() === "103,104");

  const stacked = findStudents([{ name: "Sheet1", rows: [["FORM ONE RED"], ["No", "Names"], ["1", "Ali Juma"], ["2", "Ali Juma"], [], ["FORM ONE BLUE"], ["No", "Names"], ["1", "Ali Juma"]] }]);
  check("several lists on one sheet; the same row twice counts once", stacked.students.length === 2 && classes(stacked.students) === "Form 1 Red; Form 1 Blue" && stacked.skipped === 1, stacked);
  const headless = findStudents([{ name: "", rows: readCsv("No,,Name,Phone\n1,4210,Ali Juma,0711000111\n2,4213,Ali Juma,0711000112\n3,4219,Achieng Otieno,0711000113") }]);
  check("admission numbers are found when their heading is missing", headless.students.map((s) => s.ref).join() === "4210,4213,4219", headless);
  const chama = findStudents([{ name: "Members", rows: readCsv("Member No,Full Name,Phone\n1,Mama Njeri,0711\n2,Baba Otieno,0722\n") }], "umoja.csv");
  check("a chama's list has no class", chama.students.length === 2 && chama.students[0].group === "" && chama.students[0].ref === "1", chama);
  check("a plain column of names", findStudents([{ name: "", rows: readCsv("Achieng Otieno\nBrian Kiptoo\nFatuma Ali") }]).students.length === 3);

  check("classes in words, codes and titles", [classIn("FORM THREE EAST CLASS LIST"), classIn("form 4"), classIn("Grade 10B"), classIn("Kidato 2 Kaskazini"), classIn("Mfano High School")].join() === "Form 3 East,Form 4,Grade 10 B,Kidato 2 Kaskazini,");
  check("the whole form of a class", levelOf("Form 3 East") === "Form 3" && levelOf("Form 10") === "Form 10" && levelOf("Staff") === "" && levelOf("3 E") === "3");
  check("names already written properly are left alone", nameCase("Wanjiku wa Thiong'o") === "Wanjiku wa Thiong'o");

  check("an old .xls file is explained", (await reason(readFile(file("a.xls", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))))) === "old");
  check("a broken file is explained", (await reason(readFile(file("a.xlsx", new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))))) === "unreadable");
  check("a file with no names is explained", (await reason(readFile(file("a.csv", new TextEncoder().encode("1,2,3\n4,5,6"))))) === "empty");

  console.log(failed ? `\n${failed} FAILED` : "\nALL PASSED");
  process.exit(failed ? 1 : 0);
}
main();
