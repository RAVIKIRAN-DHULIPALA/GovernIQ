# GovernIQ — Continuous ISO 42001 Compliance Intelligence

Multi-agent governance engine on Microsoft Foundry. Four specialised agents assess every new AI feature against ISO/IEC 42001, grounded in an indexed knowledge base, and write timestamped records to an immutable compliance ledger.

Built for **Battle #2 — Reasoning Agents with Microsoft Foundry**.

## Architecture

```
Feature description
   │
   ▼
Agent 1  Risk Classifier   ◄─ Foundry IQ (Azure AI Search, clause-chunked KB)
   │  risk tier + applicable controls (validated against control catalogue)
   ▼
Agent 2  Gap Analyzer      ◄─ Fabric IQ ontology (src/data/ontology.json)
   │  deterministic gap list + audit narrative
   ▼
Agent 3  Evidence Drafter  ◄─ Foundry IQ (clause-specific excerpts)
   │  pre-filled markdown evidence artifacts
   ▼
Agent 4  Readiness Scorer  ◄─ deterministic scoring engine + gpt-4o verifier
   │  score, verdict, auto-fail rules, remediation plan
   ▼
Compliance Ledger          ◄─ Azure Blob Storage (immutable JSON records)
```

Key design decisions:

- **Deterministic core, LLM narration.** Scores, verdicts, gap lists, and auto-fail rules are pure functions over the Fabric IQ ontology (`src/lib/scoring.ts`). The LLM cannot change a verdict — it explains it. This makes outputs reproducible and auditable.
- **Anti-hallucination guard.** Every control ID emitted by any agent is validated against the control catalogue (`src/lib/validation.ts`). Unknown clause numbers are stripped, never propagated. Deterministic risk-tier floors prevent under-classification (medical/minor data can never be rated Low).
- **Injectable Azure layer.** All Azure SDKs live behind interfaces (`src/lib/azure/interfaces.ts`). The 143-test suite runs the full agent chain against in-memory fakes — no credentials required to verify the system.
- **Immutable ledger.** A ledger record can never be overwritten; re-assessments append, building the audit trail ISO 42001 requires.

## Stack

| Layer | Technology |
|---|---|
| App + API | Next.js 14 (App Router, TypeScript) |
| Reasoning | **Microsoft Foundry Agent Service** (`AGENT_BACKEND=foundry`, see FOUNDRY_AGENTS.md) — four registered prompt agents invoked via the Responses API, Agents 1 & 3 grounded by the Azure AI Search tool *inside* the run. Fallback: direct Azure OpenAI (`AGENT_BACKEND=openai`) |
| Models | gpt-4o-mini (Agents 1–3), gpt-4o (Agent 4 critic) |
| Knowledge (Foundry IQ) | Azure AI Search, clause-chunked markdown index |
| Semantic layer (Fabric IQ) | Seeded ontology JSON (entities, risk tiers, scoring) |
| Ledger | Azure Blob Storage |
| Tests | Vitest — 143 tests incl. edge cases |

## Getting started

```bash
npm install
cp .env.example .env.local        # fill in your Azure values (see DEPLOYMENT.md)
npm run kb:chunk                  # chunk knowledge base into clause-level files
npm run azure:index               # create the AI Search index
npm run azure:upload              # upload chunks to the index
npm run azure:smoke               # verify all three Azure bindings
npm run dev                       # http://localhost:3000
```

Provisioning all Azure resources from zero: follow **DEPLOYMENT.md** (az CLI, copy-paste).

## Configurability (Settings UI + API)

Everything an organisation needs to adapt is runtime-editable at `/settings` (admin role) or via API — persisted in blob storage, versioned, with reset-to-seed:

| What | UI | API |
|---|---|---|
| Fabric IQ ontology (risk tiers, control catalogue, thresholds, auto-fail rules) | Settings → Ontology | `GET/PUT /api/config/ontology` |
| Organisation profile (products, AIMS register, demo scenarios) | Settings → Organisation | `GET/PUT /api/config/organisation` |
| Knowledge base documents (PDF/markdown upload → chunk → index) | Settings → Documents | `GET/POST /api/documents`, `DELETE /api/documents/{name}` |
| Users, roles, daily limits | Settings → Users | `GET/POST /api/users`, `PATCH /api/users/{id}` |
| Reset config to shipped seeds | Settings → any config tab | `POST /api/config/reset` |

Every config save is validated for schema correctness **and referential integrity** — you cannot delete a control still referenced by a risk tier or product; thresholds must stay ordered; severity weights monotone; demo scenarios must point at real products. Invalid edits return HTTP 422 with the complete error list. A corrupted persisted config falls back to last-known-good, never bricking the app.

## Authentication & usage limits

- **Microsoft login** (Azure AD / Entra ID) — configure `AZURE_AD_*` env vars; users auto-provision on first sign-in as `member`, emails in `ADMIN_EMAILS` become `admin`.
- **Username/password** — local accounts with PBKDF2-SHA512 hashing (120k iterations), generic failure messages (no user enumeration), 5-failures → 15-minute lockout, password policy (≥10 chars, letter + digit).
- **Bootstrap** — first run with an empty user store creates an admin from `ADMIN_USERNAME`/`ADMIN_PASSWORD`.
- **Roles** — `member`: run assessments, read everything; `admin`: plus all Settings mutations. Invariants enforced: you cannot demote/disable yourself, nor remove the last enabled admin.
- **Quotas** — per-user daily assessment limits (default `DEFAULT_DAILY_ASSESSMENT_LIMIT=10`, per-user override, `-1` unlimited, `0` blocked). Exceeding returns HTTP 429; remaining quota shows in the header and in every assess response (`_usage`).
- All pages and APIs require a session except `/login`, `/api/auth/*`, `/api/health`.

## Tests

```bash
npm test                # 234 tests, no Azure credentials needed
npm run test:coverage   # coverage report for src/lib
```

Covered: scoring threshold boundaries (80/79, 55/54), all four auto-fail rules incl. negative cases, hallucinated-clause stripping at every agent stage, risk-tier floor escalation, malformed/fenced/prose-wrapped LLM JSON, LLM and Azure outage fallbacks per stage, ledger immutability and id-collision safety, retry/backoff semantics (429/5xx vs 401), input validation edges, the three PRD demo scenarios end-to-end, PDF clause splitting (TOC ghosts, page furniture, scanned PDFs), config schema + referential integrity + corruption fallback + version bumps, password hashing/policy/lockout/bootstrap, admin-safety invariants, AAD auto-provisioning, quota boundaries/UTC rollover/per-user isolation, document ingestion guards (size/type/duplicate/replace), and 401/403/422/429 API paths — including proof that an ontology edit changes a live verdict.

## API

| Route | Method | Purpose |
|---|---|---|
| `/api/assess` | POST | Run the 4-agent chain `{product_id, feature_description}` → ledger record |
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

## Knowledge base & ISO copyright

The repo ships the synthetic SOA and AIMS policy register only. To index the real standard, drop your licensed ISO/IEC 42001:2023 PDF anywhere in `knowledge_base/` and run:

```bash
npm run kb:ingest     # PDF → one markdown file per clause/control in knowledge_base/iso/
npm run kb:chunk      # clause-level chunking
npm run azure:upload  # push to the Foundry IQ index
```

The ingester recognises management clause headings (`6.1.2 AI risk assessment`) and Annex A controls (`A.6.2 Data governance`), strips page furniture, and drops table-of-contents ghosts. **Spot-check the generated markdown** — PDF extraction is ~90% reliable; fix any broken headings before uploading. The standard text is copyrighted: `.gitignore` excludes the PDF and all generated ISO markdown so it cannot be committed or shipped.

## Responsible AI

GovernIQ outputs are decision-support artifacts, not final compliance verdicts. Every record and artifact carries a review notice; human oversight is architecturally required (ISO 42001 Clause 5.1).
