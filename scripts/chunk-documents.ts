/**
 * Clause-level chunker (PRD §6 critical implementation note).
 *
 * Reads every .md file in knowledge_base/ and splits it into clause-level
 * chunks written to knowledge_base/chunks/. Bulk-ingesting whole documents
 * produces poor retrieval on clause-level questions; one chunk per clause
 * ensures agents retrieve and cite exact control text.
 *
 * IMPORTANT — ISO 42001 standard text is copyrighted. This repo ships only
 * the synthetic SOA and AIMS policy register. After purchasing the standard,
 * convert each clause to markdown files named like:
 *   knowledge_base/iso/clause_6_1_2_risk_assessment.md
 *   knowledge_base/iso/annex_a_6_2_data_governance.md
 * and re-run this script. They will be chunked and indexed alongside.
 *
 * Usage: npm run kb:chunk
 */
import * as fs from "fs";
import * as path from "path";

const KB_DIR = path.join(process.cwd(), "knowledge_base");
const OUT_DIR = path.join(KB_DIR, "chunks");

interface Chunk {
  id: string;
  clause: string;
  title: string;
  content: string;
  source_document: string;
}

function findControlId(text: string): string {
  const m = text.match(/A\.\d{1,2}\.\d{1,2}/);
  return m ? m[0] : "general";
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
}

function chunkFile(filePath: string): Chunk[] {
  const source = path.basename(filePath);
  const raw = fs.readFileSync(filePath, "utf-8");
  // Split on level-2/3 headings; keep heading with its body.
  const sections = raw.split(/\n(?=#{2,3}\s)/g);
  const chunks: Chunk[] = [];
  for (const section of sections) {
    const body = section.trim();
    if (body.length < 80) continue; // skip front-matter scraps
    const headingMatch = body.match(/^#{2,3}\s+(.+)$/m);
    const title = headingMatch ? headingMatch[1].trim() : source;
    const clause = findControlId(body);
    chunks.push({
      id: `${slug(source)}__${slug(title)}__${chunks.length}`,
      clause,
      title,
      content: body.slice(0, 6000),
      source_document: source
    });
  }
  return chunks;
}

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && e.name !== "chunks") return walk(p);
    return e.isFile() && e.name.endsWith(".md") ? [p] : [];
  });
}

function main() {
  const files = walk(KB_DIR);
  if (files.length === 0) {
    console.error(`No .md files found in ${KB_DIR}`);
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // Clean previous chunks
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (f.endsWith(".json")) fs.unlinkSync(path.join(OUT_DIR, f));
  }
  let total = 0;
  for (const file of files) {
    const chunks = chunkFile(file);
    for (const c of chunks) {
      fs.writeFileSync(
        path.join(OUT_DIR, `${c.id}.json`),
        JSON.stringify(c, null, 2)
      );
    }
    console.log(`${path.basename(file)} → ${chunks.length} chunks`);
    total += chunks.length;
  }
  console.log(`\nDone. ${total} clause-level chunks in knowledge_base/chunks/`);
  console.log("Next: npm run azure:index && npm run azure:upload");
}

main();
