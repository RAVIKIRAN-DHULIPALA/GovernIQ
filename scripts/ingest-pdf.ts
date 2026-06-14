/**
 * PDF → clause-level markdown ingestion.
 *
 * Drop your licensed ISO/IEC 42001:2023 PDF anywhere in knowledge_base/
 * (e.g. knowledge_base/iso42001.pdf) and run:
 *
 *   npm run kb:ingest          # this script
 *   npm run kb:chunk           # clause-level chunking
 *   npm run azure:upload       # push to the Foundry IQ index
 *
 * Output: one markdown file per clause / Annex A control in
 * knowledge_base/iso/, named like clause_6_1_2_ai_risk_assessment.md.
 *
 * NOTE — the generated markdown is derived from a copyrighted standard.
 * It is written for YOUR private index only; .gitignore excludes it so it
 * can never be committed or shipped accidentally.
 *
 * Spot-check the output: PDF text extraction is imperfect. Expect to fix
 * the occasional broken heading or merged line before uploading.
 */
import * as fs from "fs";
import * as path from "path";
// pdf-parse's index.js runs a self-test when loaded as a non-child module;
// import the library file directly to avoid it.
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import {
  sectionFilename,
  sectionToMarkdown,
  splitIntoClauses
} from "./lib/clauseSplitter";

const KB_DIR = path.join(process.cwd(), "knowledge_base");
const OUT_DIR = path.join(KB_DIR, "iso");

function findPdfs(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && e.name !== "chunks") return findPdfs(p);
    return e.isFile() && e.name.toLowerCase().endsWith(".pdf") ? [p] : [];
  });
}

async function main() {
  const pdfs = findPdfs(KB_DIR);
  if (pdfs.length === 0) {
    console.error(
      `No PDF found. Drop your ISO/IEC 42001 PDF into ${KB_DIR}/ and re-run.`
    );
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  let totalSections = 0;

  for (const pdfPath of pdfs) {
    console.log(`Extracting ${path.basename(pdfPath)} …`);
    const data = await pdfParse(fs.readFileSync(pdfPath));
    console.log(`  ${data.numpages} pages, ${data.text.length} chars of text`);

    const sections = splitIntoClauses(data.text);
    if (sections.length === 0) {
      console.error(
        "  No clause headings recognised. The PDF may be scanned images " +
          "(needs OCR) or use unusual numbering. Inspect the extracted text " +
          "with: npx tsx -e \"console.log(require('fs').readFileSync(0,'utf8'))\""
      );
      continue;
    }

    for (const s of sections) {
      const file = path.join(OUT_DIR, sectionFilename(s));
      fs.writeFileSync(file, sectionToMarkdown(s));
    }
    const annexCount = sections.filter((s) => s.kind === "annex").length;
    console.log(
      `  → ${sections.length} sections (${annexCount} Annex A controls, ` +
        `${sections.length - annexCount} management clauses) in knowledge_base/iso/`
    );
    totalSections += sections.length;
  }

  if (totalSections > 0) {
    console.log(
      `\nDone. Review the files in knowledge_base/iso/, then run:` +
        `\n  npm run kb:chunk && npm run azure:upload`
    );
  } else {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("Ingestion failed:", e.message);
  process.exit(1);
});
