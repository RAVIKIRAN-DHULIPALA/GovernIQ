# Statement of Applicability (SOA)
## Organisation: AXIOM-DEMO (Synthetic Data — For Demonstration Only)
## Standard: ISO/IEC 42001:2023 — AI Management System
## Version: 1.0 | Date: June 2026
## Classification: SYNTHETIC — Not real organisational data

> ⚠️ This dataset is entirely synthetic and fictitious. It is created for hackathon demonstration purposes only. It does not represent any real organisation, real compliance status, or real audit evidence.

---

## Annex A Controls — Statement of Applicability

### A.2 — Policies Related to AI

| Control ID | Control Name | Applicable | Status | Responsible Role | Justification |
|---|---|---|---|---|---|
| A.2.1 | AI Policy | Yes | Implemented | Chief AI Officer | Business requirement — governs all AI system development and deployment across AXIOM-DEMO products |
| A.2.2 | AI Policy Communication | Yes | Partial | HR Director | Policy exists but formal communication programme to all staff not yet completed |

---

### A.3 — Internal Organisation

| Control ID | Control Name | Applicable | Status | Responsible Role | Justification |
|---|---|---|---|---|---|
| A.3.1 | Roles and Responsibilities for AI | Yes | Implemented | CTO | Defined in AIMS-POL-003; AI Lead, Data Owner, and Risk Owner roles assigned per product |
| A.3.2 | Reporting | Yes | Partial | AI Governance Board | Monthly reporting cadence established; board-level AI risk dashboard in progress |

---

### A.4 — Resources for AI Systems

| Control ID | Control Name | Applicable | Status | Responsible Role | Justification |
|---|---|---|---|---|---|
| A.4.1 | AI System Impact Assessment Resources | Yes | Partial | Engineering Lead | Impact assessment template exists; not consistently applied to new features |
| A.4.2 | Competence for AI | Yes | Implemented | HR Director | AI competency framework defined; training completed for engineering team |

---

### A.5 — Assessing Impacts of AI Systems

| Control ID | Control Name | Applicable | Status | Responsible Role | Justification |
|---|---|---|---|---|---|
| A.5.1 | AI System Impact Assessment Process | Yes | Partial | Risk Officer | Process documented in AIMS-POL-007; applied retroactively to existing products, not yet triggered for new features automatically |
| A.5.2 | Documentation of AI System Impacts | Yes | Not Started | Risk Officer | No systematic documentation of impact assessments per product — critical gap |

---

### A.6 — AI System Life Cycle

| Control ID | Control Name | Applicable | Status | Responsible Role | Justification |
|---|---|---|---|---|---|
| A.6.1 | AI System Risk Assessment | Yes | Partial | Engineering Lead | Risk assessment performed at project start; not reassessed when features added mid-cycle |
| A.6.2 | Data Governance for AI | Yes | Partial | Data Owner | Data classification policy exists; enforcement inconsistent across voice AI products |
| A.6.3 | AI System Development | Yes | Implemented | Engineering Lead | SDLC includes AI-specific checkpoints per AIMS-POL-009 |
| A.6.4 | AI System Testing | Yes | Partial | QA Lead | Functional testing complete; bias and fairness testing not yet formalised |
| A.6.5 | AI System Deployment | Yes | Partial | DevOps Lead | Deployment runbooks exist; governance sign-off step not yet mandatory |
| A.6.6 | AI System Operation and Monitoring | Yes | Not Started | DevOps Lead | No formal operational monitoring framework for AI-specific metrics — gap |
| A.6.7 | AI System Decommissioning | Yes | Not Started | Engineering Lead | No decommissioning procedure defined — low priority, flagged for Phase 2 |

---

### A.7 — Data for AI Systems

| Control ID | Control Name | Applicable | Status | Responsible Role | Justification |
|---|---|---|---|---|---|
| A.7.1 | Data Management | Yes | Partial | Data Owner | Data lineage tracking in place for structured data; voice and document data pipelines not fully covered |
| A.7.2 | Data Quality | Yes | Partial | Data Owner | Quality checks implemented for SQL-based products; NLP/voice data quality metrics undefined |
| A.7.3 | Data Provenance | Yes | Not Started | Data Owner | No systematic provenance tracking across third-party training data sources — gap |

---

### A.8 — Information for Interested Parties About AI Systems

| Control ID | Control Name | Applicable | Status | Responsible Role | Justification |
|---|---|---|---|---|---|
| A.8.1 | Transparency of AI Systems | Yes | Partial | Product Owner | AI disclosure present in JHire; missing in RestroZap and voice ordering products |
| A.8.2 | Communication About Intended Use | Yes | Implemented | Product Owner | Product documentation specifies intended use cases and limitations |
| A.8.3 | Instructions for Use of AI Systems | Yes | Partial | Product Owner | User guides exist for web products; voice AI products lack formal usage instructions |
| A.8.4 | Third-Party AI Systems | Yes | Not Started | Procurement Lead | No formal vendor assessment process for third-party AI models and APIs — critical gap |

---

### A.9 — Use of AI Systems

| Control ID | Control Name | Applicable | Status | Responsible Role | Justification |
|---|---|---|---|---|---|
| A.9.1 | Intended Use | Yes | Implemented | Product Owner | Intended use documented and technically enforced per product |
| A.9.2 | Human Oversight of AI Systems | Yes | Partial | Engineering Lead | Human review workflows exist for JHire scoring; not implemented for autonomous voice ordering decisions |
| A.9.3 | Responsibilities of the User | Yes | Partial | Legal Counsel | Terms of service updated; AIMS-specific user obligations not yet explicitly stated |

---

### A.10 — Third-Party and Customer Relationships

| Control ID | Control Name | Applicable | Status | Responsible Role | Justification |
|---|---|---|---|---|---|
| A.10.1 | AI in Supply Chain | Yes | Not Started | Procurement Lead | No AI supply chain risk assessment process — gap flagged by internal audit |
| A.10.2 | Customers and Stakeholders | Yes | Partial | Account Manager | Customer AI disclosure process started; not yet standardised across all products |
| A.10.3 | Responsible Use of AI by Customers | Yes | Partial | Legal Counsel | Acceptable use policy drafted; not yet contractually enforced |

---

## Compliance Summary (AXIOM-DEMO — Synthetic)

| Status | Count | Percentage |
|---|---|---|
| Implemented | 8 | 32% |
| Partial | 13 | 52% |
| Not Started | 5 | 20% |
| **Overall Readiness** | | **~44%** |

### Critical Gaps (Not Started Controls)
1. **A.5.2** — Documentation of AI System Impacts
2. **A.6.6** — AI System Operation and Monitoring
3. **A.6.7** — AI System Decommissioning
4. **A.7.3** — Data Provenance
5. **A.8.4** — Third-Party AI Systems

---

*This document is synthetic data generated for hackathon demonstration. All organisation names, statuses, and compliance figures are fictitious.*
