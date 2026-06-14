/**
 * Pure clause-splitting logic for ISO/IEC 42001 PDF text.
 * Separated from the ingestion script so it is unit-testable.
 *
 * Recognised headings in extracted PDF text:
 *   - Management clauses:  "4 Context of the organization", "6.1.2 AI risk assessment"
 *   - Annex A controls:    "A.6.2 Data governance" (also "A.6.2.1" sub-items)
 */

export interface ClauseSection {
  /** e.g. "6.1.2" or "A.6.2" */
  id: string;
  title: string;
  body: string;
  kind: "clause" | "annex";
}

const CLAUSE_HEADING = /^(\d{1,2}(?:\.\d{1,2}){0,3})\s+([A-Z][^\n]{2,80})$/;
const ANNEX_HEADING = /^(A\.\d{1,2}(?:\.\d{1,2})?)\s+([A-Z][^\n]{2,80})$/;

/** Lines that are PDF page furniture, not content. */
const NOISE_PATTERNS: RegExp[] = [
  /^\s*\d{1,3}\s*$/, // bare page numbers
  /^©\s?ISO\/?IEC.*$/i,
  /^ISO\/IEC\s*42001:2023.*$/i,
  /^Licensed to .*/i,
  /^All rights reserved.*$/i,
  /^BS\s+ISO\/IEC.*$/i
];

export function stripNoise(text: string): string {
  return text
    .split("\n")
    .filter((line) => !NOISE_PATTERNS.some((p) => p.test(line.trim())))
    .join("\n");
}

/**
 * Split extracted PDF text into clause-level sections.
 * Content before the first recognised heading (cover, foreword, contents)
 * is dropped. Sections shorter than minBodyLength are skipped (likely
 * table-of-contents echoes of the same headings).
 */
export function splitIntoClauses(
  rawText: string,
  opts: { minBodyLength?: number } = {}
): ClauseSection[] {
  const minBody = opts.minBodyLength ?? 40;
  const text = stripNoise(rawText);
  const lines = text.split("\n").map((l) => l.trim());

  const sections: ClauseSection[] = [];
  let current: ClauseSection | null = null;
  const push = () => {
    if (!current) return;
    current.body = current.body.trim();
    if (current.body.length >= minBody) sections.push(current);
    current = null;
  };

  for (const line of lines) {
    const annex = line.match(ANNEX_HEADING);
    const clause = annex ? null : line.match(CLAUSE_HEADING);
    if (annex || clause) {
      push();
      const m = (annex ?? clause)!;
      current = {
        id: m[1],
        title: m[2].trim(),
        body: "",
        kind: annex ? "annex" : "clause"
      };
    } else if (current) {
      current.body += line + "\n";
    }
  }
  push();

  // Deduplicate (table of contents can produce heading-only ghosts that
  // survived minBody; keep the longest body per id).
  const byId = new Map<string, ClauseSection>();
  for (const s of sections) {
    const existing = byId.get(s.id);
    if (!existing || s.body.length > existing.body.length) byId.set(s.id, s);
  }
  return Array.from(byId.values());
}

export function sectionFilename(s: ClauseSection): string {
  const slugTitle = s.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50);
  const slugId = s.id.toLowerCase().replace(/\./g, "_");
  return s.kind === "annex"
    ? `annex_${slugId}_${slugTitle}.md`
    : `clause_${slugId}_${slugTitle}.md`;
}

export function sectionToMarkdown(s: ClauseSection): string {
  const label = s.kind === "annex" ? "Annex A control" : "Clause";
  return (
    `## ${s.id} — ${s.title}\n\n` +
    `*ISO/IEC 42001:2023 ${label}*\n\n` +
    `${s.body}\n`
  );
}
