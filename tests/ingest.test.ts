/**
 * PDF clause-splitter — heading recognition, noise stripping,
 * TOC deduplication, and filename/markdown generation edges.
 */
import { describe, expect, it } from "vitest";
import {
  sectionFilename,
  sectionToMarkdown,
  splitIntoClauses,
  stripNoise
} from "../scripts/lib/clauseSplitter";

const SAMPLE = `
ISO/IEC 42001:2023
Contents
4 Context of the organization
6.1.2 AI risk assessment
A.6.2 Data governance

Foreword
This document was prepared by Joint Technical Committee.

4 Context of the organization
The organization shall determine external and internal issues that are
relevant to its purpose and that affect its ability to achieve the intended
outcomes of its AI management system.
42
© ISO/IEC 2023 — All rights reserved

4.1 Understanding the organization
The organization shall determine relevant requirements of interested parties
and decide which of these will be addressed through the AI management system.

6.1.2 AI risk assessment
The organization shall define and apply an AI risk assessment process that
identifies risks related to the development and use of AI systems, analyses
and evaluates them against the established risk criteria.

A.6.2 Data governance
ISO/IEC 42001:2023
The organization shall define, document and implement data management
processes for AI systems including provenance, quality, and protection of
sensitive data categories used in training and operation.
`;

describe("stripNoise", () => {
  it("removes page numbers, copyright lines, and standard banners", () => {
    const out = stripNoise(SAMPLE);
    expect(out).not.toMatch(/^42$/m);
    expect(out).not.toMatch(/© ISO/);
    expect(out).not.toMatch(/^ISO\/IEC\s*42001:2023$/m);
  });
  it("keeps real content untouched", () => {
    expect(stripNoise(SAMPLE)).toContain("AI risk assessment process");
  });
});

describe("splitIntoClauses", () => {
  const sections = splitIntoClauses(SAMPLE);

  it("recognises management clauses and annex controls", () => {
    const ids = sections.map((s) => s.id);
    expect(ids).toContain("4");
    expect(ids).toContain("4.1");
    expect(ids).toContain("6.1.2");
    expect(ids).toContain("A.6.2");
  });

  it("tags kinds correctly", () => {
    expect(sections.find((s) => s.id === "A.6.2")?.kind).toBe("annex");
    expect(sections.find((s) => s.id === "6.1.2")?.kind).toBe("clause");
  });

  it("drops front matter and table-of-contents ghosts (edge)", () => {
    // TOC lists "4 Context..." with no body — only the real section survives.
    const fours = sections.filter((s) => s.id === "4");
    expect(fours).toHaveLength(1);
    expect(fours[0].body).toContain("external and internal issues");
    expect(sections.some((s) => s.title.includes("Foreword"))).toBe(false);
  });

  it("clause body excludes the next section's content", () => {
    const c612 = sections.find((s) => s.id === "6.1.2")!;
    expect(c612.body).toContain("risk assessment process");
    expect(c612.body).not.toContain("data management");
  });

  it("returns empty for unstructured text (edge: scanned/OCR-less PDF)", () => {
    expect(splitIntoClauses("just some flowing prose without headings")).toEqual([]);
  });

  it("returns empty for empty input (edge)", () => {
    expect(splitIntoClauses("")).toEqual([]);
  });

  it("ignores headings with bodies below the minimum length (edge)", () => {
    const tiny = "6.1 Actions\nShort.\n";
    expect(splitIntoClauses(tiny)).toEqual([]);
    expect(splitIntoClauses(tiny, { minBodyLength: 3 })).toHaveLength(1);
  });
});

describe("sectionFilename / sectionToMarkdown", () => {
  const annex = splitIntoClauses(SAMPLE).find((s) => s.id === "A.6.2")!;
  const clause = splitIntoClauses(SAMPLE).find((s) => s.id === "6.1.2")!;

  it("generates the PRD-style filenames", () => {
    expect(sectionFilename(annex)).toBe("annex_a_6_2_data_governance.md");
    expect(sectionFilename(clause)).toBe("clause_6_1_2_ai_risk_assessment.md");
  });

  it("markdown starts with a ## heading carrying the control id (chunker contract)", () => {
    const md = sectionToMarkdown(annex);
    expect(md.startsWith("## A.6.2 — Data governance")).toBe(true);
    expect(md).toContain("Annex A control");
  });

  it("filenames are filesystem-safe even for hostile titles (edge)", () => {
    const f = sectionFilename({
      id: "A.9.9",
      title: "Weird / Title: with*chars?",
      body: "x",
      kind: "annex"
    });
    expect(f).toMatch(/^annex_a_9_9_[a-z0-9_]+\.md$/);
  });
});
