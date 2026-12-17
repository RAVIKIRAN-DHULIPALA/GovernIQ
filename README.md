# GovernIQ — Continuous ISO 42001 Compliance Intelligence

Multi-agent governance engine on Microsoft Foundry. Four specialised agents assess every new AI feature against ISO/IEC 42001, grounded in an indexed knowledge base, and write timestamped records to an immutable compliance ledger.

Built for **Battle #2 — Reasoning Agents with Microsoft Foundry**.

---

## Azure Services Used

| Service | SKU | Purpose |
|---|---|---|
| **Azure AI Services** (Foundry resource) | S0, AIServices kind | Hosts the Foundry Agent Service and all model deployments. Single resource provides both the Foundry project endpoint and the OpenAI-compatible API. |
| **Microsoft Foundry Agent Service** | (within Azure AI Services) | Registers and runs the four prompt agents. Agents are invoked via the Responses API with `agent_reference`. Agent 1 & 3 have Azure AI Search bound as a tool — retrieval happens inside the Foundry run. |
| **Azure OpenAI** | (deployments within Azure AI Services) | gpt-4.1 for Agents 1 & 3 (search-grounded), gpt-4o-mini for Agent 2 and ISO KB Chat, o4-mini for Agent 4 (reasoning critic/verifier). |
| **Azure AI Search** | Standard S1 | ISO 42001 knowledge base — ~300 clause-level chunks indexed from the standard. Used by Agents 1 & 3 via the Foundry tool binding, and by /api/chat for KB-grounded streaming responses. |
| **Azure Blob Storage** | LRS | Compliance ledger (immutable append-only JSON records), plus runtime config: ontology, organisation profile, user store. |
| **Microsoft Entra ID / Azure AD** | (optional) | OAuth sign-in for end users. `DefaultAzureCredential` for app-to-service auth (Foundry + Storage). |

> **What is NOT an Azure service:** The control ontology (risk tiers, control catalogue, scoring thresholds, auto-fail rules) is a local JSON file (`src/data/ontology.json`) seeded at startup and optionally edited at runtime via the Settings UI. It is persisted in Blob Storage but is not a managed Azure service. The deterministic scoring engine (`src/lib/scoring.ts`) runs entirely in-process.

---

## Core System Architecture

> Next.js is the delivery layer only. The system is the agent chain, the Azure services it calls, and the in-process deterministic engine. This diagram shows exactly that.

```
  ASSESSMENT REQUEST
  { product_id, feature_description, [code_snippet] }
           │
           ├─ code_snippet present? ──────────────────────────────────────────┐
           │                                                                  │
           │                              LLM pre-processor  (gpt-4o-mini)   │
           │                              · data types processed              │
           │                              · AI/ML model usage & autonomy      │
           │                              · user groups affected              │
           │                              └─► enrichedDescription ────────────┤
           │                                                                  │
           ▼◄─────────────────────────────────────────────────────────────────┘
  ┌──────────────────────────────────────────────────────────────────────────┐
  │          MICROSOFT FOUNDRY AGENT SERVICE                                 │
  │          Azure AI Services · AIProjectClient SDK                         │
  │          Responses API · agent_reference invocation                      │
  │          Auth: DefaultAzureCredential (az login / managed identity)      │
  │                                                                          │
  │  ┌─────────────────────────────────────────────────────────────────────┐ │
  │  │  AGENT 1  ·  Risk Classifier                          gpt-4.1       │ │
  │  │                                                                     │ │
  │  │  input  : feature description + product context                     │ │
  │  │  tool   : azure_ai_search ──► <your-index-name> index ◄─────────────┼─┼─── Azure AI Search
  │  │           (queries run inside Foundry, not in app code)             │ │
  │  │  output : risk_tier · applicable_controls · citations · rationale   │ │
  │  │  guard  : control IDs validated vs catalogue · risk-tier floor rules│ │
  │  └──────────────────────────────┬──────────────────────────────────────┘ │
  │                                 │  risk_tier + applicable_controls        │
  │  ┌──────────────────────────────▼──────────────────────────────────────┐ │
  │  │  AGENT 2  ·  Gap Analyzer                             gpt-4o-mini   │ │
  │  │                                                                     │ │
  │  │  input  : risk_tier + applicable_controls + AIMS register           │ │
  │  │  logic  : cross-reference controls × AIMS register ◄────────────────┼─┼─── Control Ontology
  │  │           deterministic (scoring.ts) — LLM narrates only            │ │    (in-process JSON)
  │  │  output : gaps [ { control_id, severity } ] + audit narrative       │ │
  │  └──────────────────────────────┬──────────────────────────────────────┘ │
  │                                 │  gap list                               │
  │  ┌──────────────────────────────▼──────────────────────────────────────┐ │
  │  │  AGENT 3  ·  Evidence Drafter                         gpt-4.1       │ │
  │  │                                                                     │ │
  │  │  input  : gaps + feature description + product context              │ │
  │  │  tool   : azure_ai_search ──► clause text fetched per gap ◄─────────┼─┼─── Azure AI Search
  │  │  output : evidence artifacts (pre-filled markdown, one per gap)     │ │
  │  └──────────────────────────────┬──────────────────────────────────────┘ │
  │                                 │  artifacts                              │
  │  ┌──────────────────────────────▼──────────────────────────────────────┐ │
  │  │  AGENT 4  ·  Readiness Scorer  (Critic / Verifier)    o4-mini       │ │
  │  │                                                                     │ │
  │  │  input  : full chain output (tier · gaps · evidence · narrative)    │ │
  │  │  score  : deterministic — gap severity × weights (scoring.ts) ◄─────┼─┼─── Scoring Engine
  │  │  reason : o4-mini step-by-step critique of chain coherence          │ │    (in-process)
  │  │  output : readiness_score (0–100) · verdict (PASS/COND/FAIL)        │ │
  │  │           remediation_plan · verifier_notes · reasoning_summary     │ │
  │  │           auto_fail_triggered                                        │ │
  │  │  guard  : PASS ≥ 80 · CONDITIONAL ≥ 55 · auto-fail rules enforced  │ │
  │  └──────────────────────────────┬──────────────────────────────────────┘ │
  └─────────────────────────────────┼────────────────────────────────────────┘
                                    │  LedgerRecord (immutable JSON)
                                    ▼
                    ┌───────────────────────────────────┐
                    │  Azure Blob Storage                │
                    │  <your-container>/                │
                    │  GOV-YYYY-MMDD-XXXXX.json          │
                    │  append-only · never overwritten   │
                    └───────────────────────────────────┘


  SUPPORTING COMPONENTS
  ─────────────────────────────────────────────────────────────────────────

  Azure AI Services  (AIServices kind · S0)
  ├── Foundry Project: governiq
  │   ├── governiq-risk-classifier      gpt-4.1    + azure_ai_search tool
  │   ├── governiq-gap-analyzer         gpt-4o-mini
  │   ├── governiq-evidence-drafter     gpt-4.1    + azure_ai_search tool
  │   └── governiq-readiness-scorer     o4-mini
  │   └── Project Connection: <your-search-connection> ──► Azure AI Search
  └── Model Deployments: gpt-4.1 · gpt-4o-mini · o4-mini

  Azure AI Search  (<your-search-service>)
  └── Index: <your-index-name>
      ~300 clause-level chunks · fields: clause · title · content · source
      Connected to Foundry project → bound as tool in Agent 1 & 3

  Azure Blob Storage  (<your-storage-account> · <your-container>)
  ├── GOV-*.json           assessment ledger (append-only)
  ├── config/ontology.json risk tiers · controls · thresholds (admin-editable)
  └── config/*.json        organisation profile · users

  Control Ontology  (NOT an Azure service — in-process)
  └── src/data/ontology.json  seeded at boot · admin-editable via Settings UI
      contains: risk tier defs · ISO 42001 control catalogue · AIMS register
                scoring thresholds · auto-fail rules

  Scoring Engine  (NOT an Azure service — in-process)
  └── src/lib/scoring.ts  pure deterministic functions
      LLM narrates verdicts · scoring functions compute them
```

---

## Architecture

### System Overview

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Browser / Client                                │
│   /assess        /chat            /ledger      /settings                │
│   Assessment     ISO KB Chat      Audit trail  Config + Users           │
└───────────┬──────────┬────────────────┬──────────────┬──────────────────┘
            │          │                │              │
            ▼          ▼                ▼              ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    Next.js 14 App Router  (TypeScript)                  │
│                                                                         │
│  POST /api/assess      POST /api/chat      GET  /api/ledger             │
│  POST /api/documents   GET  /api/portfolio GET  /api/ontology           │
│  PUT  /api/config/*    PATCH /api/users    GET  /api/health             │
│                                                                         │
│  Auth: NextAuth  ──── Azure AD / Entra ID  ─── local PBKDF2 accounts   │
└───────────┬──────────────────────┬──────────────────────────────────────┘
            │ Assessment request   │ Chat request (streaming)
            ▼                      ▼
┌───────────────────────┐  ┌──────────────────────────────────────────────┐
│   Agent Orchestrator  │  │         ISO KB Chat  (streaming SSE)         │
│  src/lib/agents/      │  │         src/app/api/chat/route.ts            │
│  orchestrator.ts      │  │                                              │
│                       │  │  1. Search KB → top-5 clause excerpts        │
│  Optional pre-step:   │  │  2. Inject context into system prompt        │
│  Code snippet → LLM   │  │  3. Stream via Azure OpenAI gpt-4o-mini      │
│  feature extraction   │  │  4. OpenUI Lang or Markdown rendering        │
└───────────┬───────────┘  └────────────────┬─────────────────────────────┘
            │                               │
            ▼                               │
┌─────────────────────────────────────────────────────────────────────────┐
│    Microsoft Foundry Agent Service  (Azure AI Services resource)        │
│    SDK: AIProjectClient  ·  Auth: DefaultAzureCredential                │
│                                                                         │
│   Responses API  ──  agent_reference: { name, type: "agent_reference" }│
│                                                                         │
│   ┌──────────────┐ ┌─────────────┐ ┌──────────────┐ ┌───────────────┐  │
│   │  AGENT 1     │ │  AGENT 2    │ │  AGENT 3     │ │   AGENT 4     │  │
│   │ Risk         │ │ Gap         │ │ Evidence     │ │ Readiness     │  │
│   │ Classifier   │ │ Analyzer    │ │ Drafter      │ │ Scorer        │  │
│   │              │ │             │ │              │ │               │  │
│   │ gpt-4.1      │ │ gpt-4o-mini │ │ gpt-4.1      │ │ gpt-4o        │  │
│   │ + AI Search  │ │             │ │ + AI Search  │ │ (critic)      │  │
│   │ tool bound   │ │             │ │ tool bound   │ │               │  │
│   └──────┬───────┘ └──────┬──────┘ └──────┬───────┘ └───────┬───────┘  │
│          │                │               │                  │          │
└──────────┼────────────────┼───────────────┼──────────────────┼──────────┘
           │ risk tier      │ gap list       │ artifacts        │ score
           │ + controls     │               │                  │ verdict
           ▼                ▼               ▼                  ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    Azure Services                                        │
│                                                                         │
│  ┌────────────────────────────┐    ┌────────────────────────────────┐   │
│  │  Azure AI Search           │    │  Azure Blob Storage            │   │
│  │                            │    │                                │   │
│  │  Index: <your-index-name>  │    │  <your-container>/            │   │
│  │  ~300 clause-level chunks  │    │    GOV-YYYY-MMDD-*.json        │   │
│  │  clause · title · content  │    │    (immutable, append-only)    │   │
│  │                            │    │                                │   │
│  │  Used by:                  │    │  config/                       │   │
│  │  · Agent 1 & 3 via Foundry │    │    ontology.json               │   │
│  │    tool binding (in-run)   │    │    organisation.json           │   │
│  │  · /api/chat (app-side)    │    │    users.json                  │   │
│  └────────────────────────────┘    └────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────┘
           │
           ▼
┌─────────────────────────────────────────────────────────────────────────┐
│   In-process (no Azure service)                                         │
│                                                                         │
│   Control Ontology  ──  src/data/ontology.json                          │
│   · Risk tier definitions (Critical / High / Medium / Low)              │
│   · ISO 42001 control catalogue (Annex A + management clauses)          │
│   · AIMS register (org's implemented controls)                          │
│   · Scoring thresholds (PASS ≥ 80, CONDITIONAL ≥ 55)                   │
│   · Auto-fail rules (biometric data unreviewed, minor data, etc.)       │
│                                                                         │
│   Scoring Engine  ──  src/lib/scoring.ts                                │
│   · Pure deterministic functions; LLM cannot change a verdict           │
│   · Seeded from ontology.json; admin-editable at runtime via blob       │
└─────────────────────────────────────────────────────────────────────────┘
```

---

### Microsoft Foundry Agent Framework — Detail

```
┌────────────────────────────────────────────────────────────────┐
│     Azure AI Services resource  (kind: AIServices, S0)         │
│     Endpoint: <resource>.services.ai.azure.com                 │
│     Auth: DefaultAzureCredential  (az login / managed identity)│
│                                                                │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │              Foundry Project: governiq                   │  │
│  │                                                          │  │
│  │  Registered Prompt Agents  (kind: "prompt")              │  │
│  │  ┌─────────────────────┬─────────────┬────────────────┐  │  │
│  │  │ Agent name          │ Model       │ Tool           │  │  │
│  │  ├─────────────────────┼─────────────┼────────────────┤  │  │
│  │  │ governiq-risk-      │ gpt-4.1     │ azure_ai_      │  │  │
│  │  │   classifier        │             │   search ✓     │  │  │
│  │  ├─────────────────────┼─────────────┼────────────────┤  │  │
│  │  │ governiq-gap-       │ gpt-4o-mini │ —              │  │  │
│  │  │   analyzer          │             │                │  │  │
│  │  ├─────────────────────┼─────────────┼────────────────┤  │  │
│  │  │ governiq-evidence-  │ gpt-4.1     │ azure_ai_      │  │  │
│  │  │   drafter           │             │   search ✓     │  │  │
│  │  ├─────────────────────┼─────────────┼────────────────┤  │  │
│  │  │ governiq-readiness- │ gpt-4o      │ —              │  │  │
│  │  │   scorer            │             │                │  │  │
│  │  └─────────────────────┴─────────────┴────────────────┘  │  │
│  │                                                          │  │
│  │  Project Connection: <your-search-connection>                     │  │
│  │  └─► Azure AI Search  (ISO 42001 KB index)               │  │
│  └──────────────────────────────────────────────────────────┘  │
│                                                                │
│  Model Deployments                                             │
│    gpt-4.1      ── Agents 1 & 3  (AI Search tool bound)        │
│    gpt-4o-mini  ── Agent 2  ·  /api/chat streaming             │
│    o4-mini      ── Agent 4  (Readiness Scorer / critic)        │
└────────────────────────────────────────────────────────────────┘

App invocation path  (src/lib/azure/foundryAgents.ts):

  AIProjectClient(endpoint, DefaultAzureCredential)
       │
       └─► project.getOpenAIClient()
                │
                └─► openai.responses.create({
                      input: "<task payload>",
                      stream: false,
                      agent_reference: {
                        name: "governiq-risk-classifier",
                        type: "agent_reference"
                      }
                    })
                    │
                    └─► Foundry executes the registered agent:
                          · loads agent instructions (stored in Foundry)
                          · calls gpt-4.1 / gpt-4o-mini / gpt-4o
                          · AI Search tool: queries KB inside the run
                          · returns output_text
```

---

### Four-Agent Governance Chain

```
  User Input
  ┌──────────────────────────────────────────────────┐
  │ product_id  +  feature_description               │
  │ (optional) code_snippet → LLM feature extraction │
  └─────────────────────┬────────────────────────────┘
                        │
                        ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │  AGENT 1 — Risk Classifier  (Planner)                               │
  │                                                                     │
  │  Input:   enriched feature description + product context            │
  │  Model:   gpt-4.1                                                   │
  │  Tool:    Azure AI Search (via Foundry tool binding)                │
  │           → queries <your-index-name> index for clause excerpts     │
  │  Output:  risk_tier  (Critical / High / Medium / Low)               │
  │           applicable_controls  [ A.6.1, A.6.2, 6.1.2, … ]          │
  │           data_sensitivity_flags, citations, rationale              │
  │                                                                     │
  │  Guards:  control IDs validated against local catalogue             │
  │           risk-tier floor: medical/minor data → minimum High        │
  └───────────────────────────┬─────────────────────────────────────────┘
                              │  risk_tier + applicable_controls
                              ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │  AGENT 2 — Gap Analyzer  (Executor)                                 │
  │                                                                     │
  │  Input:   risk_tier + applicable_controls + AIMS register           │
  │  Model:   o4-mini  (reasoning model)-mini                                               │
  │  Tool:    none — gap detection is deterministic (in-process)        │
  │           src/lib/scoring.ts cross-references applicable controls   │
  │           against org's AIMS register to produce the gap list       │
  │  Output:  gaps  [ { control_id, severity, narrative } ]             │
  │           gap_narrative  (audit-quality prose)                      │
  │                                                                     │
  │  Note:    LLM narrates; the gap list itself is computed, not inferred│
  └───────────────────────────┬─────────────────────────────────────────┘
                              │  gap list
                              ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │  AGENT 3 — Evidence Drafter  (Executor)                             │
  │                                                                     │
  │  Input:   gaps + product context + feature description              │
  │  Model:   gpt-4.1                                                   │
  │  Tool:    Azure AI Search (via Foundry tool binding)                │
  │           → clause-specific excerpts fetched per gap                │
  │  Output:  artifacts  [ { filename, content (markdown) } ]           │
  │           one pre-filled evidence artifact per open control gap     │
  └───────────────────────────┬─────────────────────────────────────────┘
                              │  evidence artifacts
                              ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │  AGENT 4 — Readiness Scorer  (Critic / Verifier)                    │
  │                                                                     │
  │  Input:   full chain output (tier, gaps, evidence, narrative)       │
  │  Model:   o4-mini  (reasoning model)                                                    │
  │  Tool:    none — scoring is deterministic (in-process)              │
  │           src/lib/scoring.ts computes score from gap severity       │
  │           o4-mini reasons step-by-step: critiques chain coherence            │
  │  Output:  readiness_score  (0–100)                                  │
  │           verdict  (PASS / CONDITIONAL / FAIL)                      │
  │           verifier_notes  (chain coherence review)                  │
  │           remediation_plan  [ prioritised action items ]            │
  │           auto_fail_triggered  (boolean + reason)                   │
  │                                                                     │
  │  Thresholds:  PASS ≥ 80  ·  CONDITIONAL ≥ 55  ·  else FAIL         │
  │  Auto-fail:   biometric data unreviewed, minor data, etc.           │
  └───────────────────────────┬─────────────────────────────────────────┘
                              │  LedgerRecord
                              ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │  Compliance Ledger  ──  Azure Blob Storage                          │
  │  GOV-YYYY-MMDD-XXXXX.json  (immutable, append-only)                 │
  └─────────────────────────────────────────────────────────────────────┘
```

---

### ISO KB Chat — Data Flow

```
  Browser (/chat)
       │  POST /api/chat  { messages: [...] }
       ▼
  src/app/api/chat/route.ts
       │
       ├─► Azure AI Search  ──  search(question, top=5)
       │       └─► clause excerpts injected into last user message
       │           (app-side grounding, separate from Foundry tool path)
       │
       ├─► System prompt built with generatePrompt(@openuidev/lang-core)
       │       inlineMode: true  (LLM may respond in plain text OR
       │                          code-fenced OpenUI Lang blocks)
       │
       └─► Azure OpenAI  gpt-4o-mini  streaming completions
                │
                ▼  ReadableStream (chunked text)
       Browser  ──  accumulate → triple-backtick fence detected?
                         │ yes                     │ no
                         ▼                         ▼
               ThemeProvider + Renderer        ReactMarkdown
               (@openuidev/react-lang)         (plain prose)
               Cards, Tables, Steps,
               TagBlocks rendered as UI
```

---

### Azure Resource Map

```
Azure Subscription
└── Resource Group: <your-resource-group>  (your-region)
    │
    ├── Azure AI Services: <your-foundry-resource>
    │   │   Kind: AIServices  ·  SKU: S0
    │   │   Endpoint: <resource>.services.ai.azure.com
    │   │   OpenAI endpoint: <resource>.openai.azure.com
    │   │   Auth: DefaultAzureCredential (role: Azure AI User)
    │   │
    │   ├── Model Deployments
    │   │   ├── gpt-4.1         (Agents 1 & 3 — AI Search-grounded)
    │   │   ├── gpt-4o-mini     (Agent 2 · /api/chat)
    │   │   └── o4-mini         (Agent 4 — reasoning critic/verifier)
    │   │
    │   └── Foundry Project: governiq
    │       ├── Prompt Agents
    │       │   ├── governiq-risk-classifier       (gpt-4.1 + search)
    │       │   ├── governiq-gap-analyzer          (gpt-4o-mini)
    │       │   ├── governiq-evidence-drafter      (gpt-4.1 + search)
    │       │   └── governiq-readiness-scorer      (o4-mini)
    │       └── Project Connection: <your-search-connection>
    │               Type: Azure AI Search
    │               Used by: Agent 1 & 3 tool binding
    │
    ├── Azure AI Search: <your-search-service>
    │       Index: <your-index-name>
    │       ~300 clause-chunked documents
    │       Fields: id, clause, title, content, source
    │       Consumers: Foundry tool (Agents 1 & 3)  ·  /api/chat
    │
    └── Azure Storage Account: <your-storage-account>
            Container: <your-container>
            ├── GOV-YYYY-MMDD-XXXXX.json  (assessment records, immutable)
            └── config/
                ├── ontology.json      (risk tiers, controls, thresholds)
                ├── organisation.json  (products, AIMS register)
                └── users.json
```

---

### Authentication & Identity

```
Developer (local)           Azure Web App (production)
    │                               │
    │  az login                     │  System-assigned Managed Identity
    ▼                               ▼
DefaultAzureCredential ─────────────────────────────────
    │
    ├── Azure AI Services (Foundry)
    │       Required RBAC role: "Azure AI User"
    │
    └── Azure Blob Storage
            Required RBAC role: "Storage Blob Data Contributor"

End-user authentication (NextAuth):
    ├── Microsoft Entra ID / Azure AD
    │       AZURE_AD_CLIENT_ID / CLIENT_SECRET / TENANT_ID
    │       Auto-provision on first sign-in as "member"
    │       ADMIN_EMAILS list → auto-elevate to "admin"
    └── Local accounts
            PBKDF2-SHA512  (120 000 iterations)
            5 failures → 15-minute lockout
            Policy: ≥10 chars, letter + digit
```

---

### Design Decisions

- **Deterministic core, LLM narration.** Scores, verdicts, gap lists, and auto-fail rules are computed by pure functions in `src/lib/scoring.ts` over the control ontology. The LLM cannot change a verdict — it explains it. This makes outputs reproducible and auditable.
- **Anti-hallucination guard.** Every control ID emitted by any agent is validated against the local catalogue (`src/lib/validation.ts`). Unknown clause numbers are stripped before propagation. Risk-tier floors prevent under-classification (medical/minor data can never be rated Low).
- **AI Search grounding inside the Foundry run.** Azure AI Search is bound as a tool to Agents 1 and 3 at registration time. Retrieval happens inside the Foundry execution — the agent decides what to search and when, rather than the app pre-fetching context.
- **Injectable Azure layer.** All Azure SDKs live behind interfaces (`src/lib/azure/interfaces.ts`). The full agent chain can run against in-memory fakes — no credentials needed to run tests.
- **Immutable ledger.** A ledger record can never be overwritten; re-assessments always append, building the audit trail ISO 42001 requires.
- **Dual backend.** `AGENT_BACKEND=foundry` routes through registered Foundry agents. `AGENT_BACKEND=openai` uses direct Azure OpenAI chat completions as a fallback.

---

## Stack

| Layer | Technology |
|---|---|
| App + API | Next.js 14 App Router, TypeScript |
| Agent framework | **Microsoft Foundry Agent Service** — four registered prompt agents, invoked via Responses API with `agent_reference` |
| Models | gpt-4.1 (Agents 1 & 3 — search-grounded), gpt-4o-mini (Agent 2, chat), o4-mini (Agent 4 — reasoning critic) |
| Knowledge base | **Azure AI Search** — ISO 42001 clause-chunked index, tool-bound to Agents 1 & 3 inside Foundry runs; also used by /api/chat |
| Compliance ledger | **Azure Blob Storage** — immutable append-only JSON records |
| Control ontology | Local JSON (`src/data/ontology.json`) + in-process scoring engine — **not** an Azure service; persisted/editable via Blob Storage |
| Chat UI rendering | OpenUI Lang (`@openuidev/react-lang`, `@openuidev/react-ui`) — LLM responses rendered as structured UI components |
| Auth | NextAuth — Azure AD/Entra ID + local PBKDF2 accounts |
| Tests | Vitest — 234 tests, no Azure credentials needed |

---

## Getting started

```bash
npm install
cp .env.example .env.local        # fill in Azure values
npm run kb:chunk                  # chunk knowledge base into clause-level files
npm run azure:index               # create the AI Search index
npm run azure:upload              # upload chunks to the index
npm run foundry:agents            # register the 4 Foundry agents  (requires az login)
npm run azure:smoke               # verify all Azure bindings
npm run dev                       # http://localhost:3000
```

Set `AGENT_BACKEND=foundry` in `.env.local` to route assessments through the registered Foundry agents. Omit or set to `openai` to use direct Azure OpenAI completions.

Provision all Azure resources from scratch:

```bash
az login
npm run provision                 # scripts/provision-all.sh — idempotent, ~8 min
```

---

## Configurability (Settings UI + API)

Everything an organisation needs to adapt is runtime-editable at `/settings` (admin role) or via API — persisted in blob storage, versioned, with reset-to-seed:

| What | UI | API |
|---|---|---|
| Control ontology (risk tiers, control catalogue, thresholds, auto-fail rules) | Settings → Ontology | `GET/PUT /api/config/ontology` |
| Organisation profile (products, AIMS register, demo scenarios) | Settings → Organisation | `GET/PUT /api/config/organisation` |
| Knowledge base documents (PDF/markdown upload → chunk → index) | Settings → Documents | `GET/POST /api/documents`, `DELETE /api/documents/{name}` |
| Users, roles, daily limits | Settings → Users | `GET/POST /api/users`, `PATCH /api/users/{id}` |
| Reset config to shipped seeds | Settings → any config tab | `POST /api/config/reset` |

Every config save is validated for schema correctness **and referential integrity** — you cannot delete a control still referenced by a risk tier or product; thresholds must stay ordered; severity weights monotone; demo scenarios must point at real products. Invalid edits return HTTP 422 with the complete error list. A corrupted persisted config falls back to last-known-good, never bricking the app.

---

## Authentication & usage limits

- **Microsoft login** (Azure AD / Entra ID) — configure `AZURE_AD_*` env vars; users auto-provision on first sign-in as `member`, emails in `ADMIN_EMAILS` become `admin`.
- **Username/password** — local accounts with PBKDF2-SHA512 hashing (120k iterations), generic failure messages (no user enumeration), 5-failures → 15-minute lockout, password policy (≥10 chars, letter + digit).
- **Bootstrap** — first run with an empty user store creates an admin from `ADMIN_USERNAME`/`ADMIN_PASSWORD`.
- **Roles** — `member`: run assessments, read everything; `admin`: plus all Settings mutations. Invariants enforced: you cannot demote/disable yourself, nor remove the last enabled admin.
- **Quotas** — per-user daily assessment limits (default `DEFAULT_DAILY_ASSESSMENT_LIMIT=10`, per-user override, `-1` unlimited, `0` blocked). Exceeding returns HTTP 429; remaining quota shows in the header and in every assess response (`_usage`).
- All pages and APIs require a session except `/login`, `/api/auth/*`, `/api/health`.

---

## Tests

```bash
npm test                # 234 tests, no Azure credentials needed
npm run test:coverage   # coverage report for src/lib
```

Covered: scoring threshold boundaries (80/79, 55/54), all four auto-fail rules incl. negative cases, hallucinated-clause stripping at every agent stage, risk-tier floor escalation, malformed/fenced/prose-wrapped LLM JSON, LLM and Azure outage fallbacks per stage, ledger immutability and id-collision safety, retry/backoff semantics (429/5xx vs 401), input validation edges, the three PRD demo scenarios end-to-end, PDF clause splitting (TOC ghosts, page furniture, scanned PDFs), config schema + referential integrity + corruption fallback + version bumps, password hashing/policy/lockout/bootstrap, admin-safety invariants, AAD auto-provisioning, quota boundaries/UTC rollover/per-user isolation, document ingestion guards (size/type/duplicate/replace), and 401/403/422/429 API paths — including proof that an ontology edit changes a live verdict.

---

## API

| Route | Method | Purpose |
|---|---|---|
| `/api/assess` | POST | Run the 4-agent chain `{product_id, feature_description, code_snippet?}` → ledger record |
| `/api/chat` | POST | Streaming ISO KB chat `{messages}` → SSE text stream |
| `/api/ledger` | GET | All assessments, newest first |
| `/api/ledger/{id}` | GET | One assessment |
| `/api/portfolio` | GET | Organisation, products, demo scenarios |
| `/api/ontology` | GET | Control catalogue, risk tiers, thresholds |
| `/api/health` | GET | Config/readiness check (public) |
| `/api/config/ontology` | GET/PUT | Read / update the ontology (PUT: admin) |
| `/api/config/organisation` | GET/PUT | Read / update the org profile (PUT: admin) |
| `/api/config/reset` | POST | Reset config to seeds (admin) |
| `/api/documents` | GET/POST | List / upload+ingest KB documents (POST: admin, multipart `file`) |
| `/api/documents/{name}` | DELETE | Remove document + its index chunks (admin) |
| `/api/users` | GET/POST | List / create users (admin) |
| `/api/users/{id}` | PATCH | Role, disable, limit, password reset (admin) |
| `/api/users/me` | GET | Current user + remaining quota |

---

## Knowledge base & ISO copyright

The repo ships the synthetic SOA and AIMS policy register only. To index the real standard, drop your licensed ISO/IEC 42001:2023 PDF anywhere in `knowledge_base/` and run:

```bash
npm run kb:ingest     # PDF → one markdown file per clause/control in knowledge_base/iso/
npm run kb:chunk      # clause-level chunking
npm run azure:upload  # push to the AI Search index
```

The ingester recognises management clause headings (`6.1.2 AI risk assessment`) and Annex A controls (`A.6.2 Data governance`), strips page furniture, and drops table-of-contents ghosts. **Spot-check the generated markdown** — PDF extraction is ~90% reliable; fix any broken headings before uploading. The standard text is copyrighted: `.gitignore` excludes the PDF and all generated ISO markdown so it cannot be committed or shipped.

---

## Responsible AI

GovernIQ outputs are decision-support artifacts, not final compliance verdicts. Every record and artifact carries a review notice; human oversight is architecturally required (ISO 42001 Clause 5.1).

## Related: AI security audit MCP server

The MCP server that audits LLM apps and AI agents against the OWASP AI Testing Guide now lives in its own repository: [ravikiran-dhulipala/aitg-audit-mcp](https://github.com/ravikiran-dhulipala/aitg-audit-mcp). It is an independent community tool, not an official OWASP project.
