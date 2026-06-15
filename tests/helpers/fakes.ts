/**
 * In-memory fakes implementing the Azure client interfaces.
 * Tests exercise the full agent chain through these — same code paths as
 * production, no credentials required.
 */
import type {
  AzureClients,
  KnowledgeClient,
  KnowledgeDocument,
  LedgerStore,
  LlmClient,
  LlmCompletionOptions
} from "@/lib/azure/interfaces";
import type { LedgerRecord } from "@/lib/types";

export type LlmResponder = (opts: LlmCompletionOptions) => string | Promise<string>;

export class FakeLlm implements LlmClient {
  calls: LlmCompletionOptions[] = [];
  constructor(private responder: LlmResponder) {}
  async complete(opts: LlmCompletionOptions): Promise<string> {
    this.calls.push(opts);
    return this.responder(opts);
  }
}

export class FakeKnowledge implements KnowledgeClient {
  queries: string[] = [];
  constructor(private docs: KnowledgeDocument[] = defaultDocs()) {}
  async search(query: string, topK = 5): Promise<KnowledgeDocument[]> {
    this.queries.push(query);
    return this.docs.slice(0, topK);
  }
}

export class FailingKnowledge implements KnowledgeClient {
  async search(): Promise<KnowledgeDocument[]> {
    throw new Error("Azure AI Search unavailable (simulated 503)");
  }
}

export class FakeLedger implements LedgerStore {
  records: LedgerRecord[] = [];
  failOnAppend = false;
  async append(record: LedgerRecord): Promise<void> {
    if (this.failOnAppend) throw new Error("Blob write failed (simulated)");
    if (this.records.some((r) => r.assessment_id === record.assessment_id)) {
      throw new Error(`Ledger record ${record.assessment_id} already exists`);
    }
    this.records.push(record);
  }
  async list(): Promise<LedgerRecord[]> {
    return [...this.records].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }
  async get(id: string): Promise<LedgerRecord | null> {
    return this.records.find((r) => r.assessment_id === id) ?? null;
  }
  async delete(id: string): Promise<boolean> {
    const idx = this.records.findIndex((r) => r.assessment_id === id);
    if (idx === -1) return false;
    this.records.splice(idx, 1);
    return true;
  }
}

export function defaultDocs(): KnowledgeDocument[] {
  return [
    {
      id: "doc-a62",
      clause: "A.6.2",
      title: "Data Governance for AI",
      content:
        "The organisation shall define and document data governance measures for AI systems, including data classification, data flow mapping, and protection of sensitive categories such as health and biometric data.",
      source_document: "iso42001_annex_a.md",
      score: 0.92
    },
    {
      id: "doc-a84",
      clause: "A.8.4",
      title: "Third-Party AI Systems",
      content:
        "Where AI system components are provided by third parties, the organisation shall assess the supplier and establish contractual obligations covering responsible AI use.",
      source_document: "iso42001_annex_a.md",
      score: 0.89
    },
    {
      id: "doc-a51",
      clause: "A.5.1",
      title: "AI System Impact Assessment Process",
      content:
        "The organisation shall define a process to assess the potential consequences of AI systems on individuals, groups, and society throughout the system life cycle.",
      source_document: "iso42001_annex_a.md",
      score: 0.85
    }
  ];
}

/**
 * A standard "well-behaved LLM" responder covering all four agent prompts.
 */
export function wellBehavedResponder(opts: LlmCompletionOptions): string {
  if (opts.system.includes("Agent 1")) {
    return JSON.stringify({
      risk_tier: "High",
      rationale: "Voice data with medical context and a third-party AI pipeline.",
      applicable_controls: ["A.5.1", "A.6.1", "A.6.2", "A.8.4"],
      citations: [
        {
          clause: "A.6.2",
          source_document: "iso42001_annex_a.md",
          excerpt: "data governance measures for AI systems"
        }
      ]
    });
  }
  if (opts.system.includes("Agent 2")) {
    return JSON.stringify({
      narrative: "Several mandatory controls show gaps against the AIMS register."
    });
  }
  if (opts.system.includes("Agent 3")) {
    return JSON.stringify({
      artifacts: [
        {
          filename: "risk_assessment_a62.md",
          title: "A.6.2 Data Governance — Risk Assessment",
          control: "A.6.2",
          content_markdown:
            "# Data Governance Assessment\n\nScope...\n\n> DRAFT — requires review by a qualified compliance professional before submission as audit evidence."
        }
      ]
    });
  }
  // Agent 4
  return JSON.stringify({
    verifier_notes: "Outputs are coherent with the computed gap list.",
    remediation_plan: [
      {
        priority: 1,
        control: "A.6.2",
        action: "Produce data flow diagrams and a DPIA for voice data capture.",
        owner_role: "Data Owner",
        estimated_effort: "Weeks"
      }
    ]
  });
}

export function makeClients(
  responder: LlmResponder = wellBehavedResponder
): { clients: AzureClients; llm: FakeLlm; knowledge: FakeKnowledge; ledger: FakeLedger } {
  const llm = new FakeLlm(responder);
  const knowledge = new FakeKnowledge();
  const ledger = new FakeLedger();
  return { clients: { llm, knowledge, ledger }, llm, knowledge, ledger };
}
