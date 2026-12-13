# Built-in Preset Decks — Scope, Sources & Traceability

This document distinguishes Cutover's general-purpose starter example deck (`core`) from its four standards- and regulation-aligned preset decks (`owasp_top10`, `owasp_llm`, `dora`, `nis2`), recording the authoritative EU regulations, technical standards, and threat taxonomies used for the compliance and security presets. Each preset is structured with role-aligned categories and zero card duplication so facilitators can deal a focused subset (e.g. 16–24 cards for a 60–90 minute session) or run full-deck deep-dives (40–60+ cards typically require 3+ hours or multiple sessions, and the full 108-card Core example deck is best split across a workshop series).

---

## Deck Summary Matrix

| Preset ID | Deck Name | Cards | Categories | Languages | Card IDs | Primary Authority / Framework |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `core` | Cutover Core *(Starter Example)* | 108 | 10 | `en`, `fi` | `1–108` | None — non-regulatory example baseline for SaaS & cloud migration |
| `owasp_top10` | OWASP Top 10:2025 Web & App Security | 60 | 10 | `en`, `fi` | `4001–4060` | OWASP Top 10:2025 (`A01`–`A10`), OWASP ASVS 5.0 |
| `owasp_llm` | OWASP LLM & Agentic AI Security | 54 | 6 | `en`, `fi`, `la` | `1001–1054` | OWASP Top 10 for LLM Applications (2026), OWASP Agentic Top 10 (ASI01–ASI10) |
| `dora` | DORA Financial Sector Resilience | 54 | 6 | `en`, `fi` | `2001–2054` | Regulation (EU) 2022/2554 (5 pillars) + Level 2 RTS/ITS + ECB TIBER-EU |
| `nis2` | NIS2 Critical Infrastructure | 54 | 6 | `en`, `fi` | `3001–3054` | Directive (EU) 2022/2555 + Implementing Reg. (EU) 2024/2690 + ENISA Guidance |

> [!NOTE]
> **Localization Note**: Default supported languages are `en` and `fi` (100% coverage across all five built-in decks). **Latin (`la`)** is maintained as a complete non-bilingual reference and test fixture across UI strings, auxiliary metadata (`presets_metadata.json`, `facilitator_prompts.json`), and all 54 cards of the `owasp_llm` preset.

---

## 1. Cutover Core (`core` — 108 Cards, 10 Categories)

**Nature & Scope**: **General-purpose starter example deck** covering broad SaaS adoption, cloud migration cutover risk, enterprise AI integrations, governance, FinOps/lock-in, and vendor lifecycle scenarios.

> [!IMPORTANT]
> Unlike the **OWASP**, **DORA**, and **NIS2** presets below, **Cutover Core is not an official framework deck and is not formally mapped to any single regulation or compliance standard**. It is provided purely as an example collection and customizable starting baseline that teams can run out of the box or fork/replace with their own custom JSON/CSV decks (see [Custom Decks Guide](CUSTOM_DECKS.md)).

### Conceptual Inspiration
- **OWASP Cornucopia (Website App Edition v2.0)** — Gamified threat-modeling card format and collaborative workshop mechanics ([owasp.org/www-project-cornucopia](https://owasp.org/www-project-cornucopia/)).
- Broad practical cloud migration, IAM, vendor management, FinOps, operational resilience, and AI governance workshop themes (not authoritative regulatory coverage; use the dedicated `owasp_top10`, `owasp_llm`, `dora`, or `nis2` presets when formal standard/regulatory traceability is required).

---

## 2. OWASP Top 10:2025 Web & App Security (`owasp_top10` — 60 Cards, 10 Categories)

**Scope**: Comprehensive web application, API, cloud-native, and software supply-chain threat modeling directly mapped 1:1 to all ten categories of **OWASP Top 10:2025** (6 distinct concrete threat scenarios per category).

### Primary Sources
- **OWASP Top 10:2025** (`A01:2025`–`A10:2025`, [owasp.org/Top10](https://owasp.org/Top10/)):
  - `A01:2025` Broken Access Control *(incorporates SSRF in the 2025 edition)* — Cards `4001–4006`
  - `A02:2025` Security Misconfiguration — Cards `4007–4012`
  - `A03:2025` Software Supply Chain Failures — Cards `4013–4018`
  - `A04:2025` Cryptographic Failures — Cards `4019–4024`
  - `A05:2025` Injection — Cards `4025–4030`
  - `A06:2025` Insecure Design — Cards `4031–4036`
  - `A07:2025` Authentication Failures — Cards `4037–4042`
  - `A08:2025` Software or Data Integrity Failures — Cards `4043–4048`
  - `A09:2025` Security Logging and Alerting Failures — Cards `4049–4054`
  - `A10:2025` Mishandling of Exceptional Conditions — Cards `4055–4060`
- **OWASP Application Security Verification Standard (ASVS) 5.0** (May 2025) — Concrete verification controls across access control, OAuth/OIDC, cryptography, error handling, and logging.
- **OWASP API Security Top 10 (2023)** — BOLA (`API1`), BFLA (`API5`), unrestricted access to sensitive business flows (`API6`), SSRF (`API7`), and inventory/configuration exposures.

### Supporting Sources
- **OWASP Cornucopia (Website App Edition v2.0)** — Scenario framing for developer workshops.
- **MITRE CWE Top 25 Most Dangerous Software Weaknesses** — Concrete failure modes (`CWE-79`, `CWE-89`, `CWE-78`, `CWE-362`, `CWE-636`, `CWE-755`, etc.).
- **SLSA (Supply-chain Levels for Software Artifacts)** & **NIST SSDF (SP 800-218)** — Build provenance, SHA pinning, artifact signing, and release cooldown safeguards (`A03`, `A08`).
- **CIS Benchmarks** & **NIST SP 800-57 / SP 800-92** — Hardening baselines, key lifecycle management, and forensic log management (`A02`, `A04`, `A09`).

---

## 3. OWASP LLM & Agentic AI Security (`owasp_llm` — 54 Cards, 6 Categories)

**Scope**: End-to-end threat modeling for generative AI applications, RAG pipelines, MCP tool servers, autonomous multi-agent systems, and AI regulatory compliance.

### Primary Sources
- **OWASP Top 10 for Large Language Model Applications (2026 Edition)** — OWASP GenAI Security Project ([genai.owasp.org](https://genai.owasp.org/)):
  - `LLM01:2026` Prompt Injection
  - `LLM02:2026` Sensitive Information Disclosure
  - `LLM03:2026` Excessive Agency
  - `LLM04:2026` Supply Chain Vulnerabilities
  - `LLM05:2026` Data and Model Poisoning
  - `LLM06:2026` Unbounded Consumption
  - `LLM07:2026` Misinformation
  - `LLM08:2026` Hidden Context Exposure *(expanded from 2025 System Prompt Leakage)*
  - `LLM09:2026` Vector and Embedding Weaknesses
  - `LLM10:2026` Improper Output Handling
- **OWASP Top 10 for Agentic Applications (2026 Edition — `ASI01`–`ASI10`)** — OWASP Agentic Security Initiative:
  - `ASI01` Agent Goal Hijack
  - `ASI02` Tool Misuse and Exploitation
  - `ASI03` Identity and Privilege Abuse
  - `ASI04` Agentic Supply Chain Vulnerabilities *(including MCP tool poisoning / rug pull)*
  - `ASI05` Unexpected Code Execution (RCE)
  - `ASI06` Memory & Context Poisoning
  - `ASI07` Insecure Inter-Agent Communication
  - `ASI08` Cascading Failures
  - `ASI09` Human-Agent Trust Exploitation
  - `ASI10` Rogue Agents

### Supporting Sources
- **MITRE ATLAS** (*Adversarial Threat Landscape for Artificial-Intelligence Systems*, [atlas.mitre.org](https://atlas.mitre.org/)) — Adversarial techniques including indirect/multimodal injection, model extraction, embedding inversion, and sleeper backdoors.
- **NIST AI Risk Management Framework (AI RMF 1.0 — NIST AI 100-1)** & **Generative AI Profile (NIST AI 600-1)** — Trustworthy AI governance, continuous evaluation, and red-teaming.
- **EU AI Act (Regulation (EU) 2024/1689)** — High-risk classification, risk management (Art. 9), human oversight (Art. 14), robustness/cybersecurity (Art. 15), and transparency obligations (Art. 50).
- **ISO/IEC 42001:2023** & **GDPR (Art. 5, Art. 17)** — AI management accountability, PII redaction, and vector-index erasure compliance.

### Category Traceability
| Category | Cards | Primary Mapping |
| :--- | :---: | :--- |
| Prompt, Context & Guardrail Attacks | 9 | `LLM01:2026`, `LLM08:2026`, MITRE ATLAS |
| Data Privacy, RAG & Knowledge Security | 9 | `LLM02:2026`, `LLM09:2026`, GDPR Art. 5 & 17 |
| AI Supply Chain & Model Integrity | 9 | `LLM04:2026`, `LLM05:2026`, `ASI04` |
| Agentic Execution, Tools & Output Safety | 10 | `LLM03:2026`, `LLM10:2026`, `ASI01–ASI03`, `ASI05–ASI08`, `ASI10` |
| Reliability, Misinformation & Resource Abuse | 9 | `LLM06:2026`, `LLM07:2026`, `ASI09`, NIST AI 600-1 |
| AI Governance, Compliance & Observability | 8 | EU AI Act (EU) 2024/1689, NIST AI RMF, ISO/IEC 42001 |

---

## 4. DORA Financial Sector Resilience (`dora` — 54 Cards, 6 Categories)

**Scope**: Digital operational resilience threat modeling for European financial entities (banks, insurers, payment institutions, investment firms, and critical ICT suppliers) spanning all **five pillars of DORA** plus Level 2 technical standards.

### Primary Legal & Technical Sources
- **DORA Level 1**: **Regulation (EU) 2022/2554** of the European Parliament and of the Council of 14 December 2022 on digital operational resilience for the financial sector (Articles 5–45).
- **Commission Delegated Regulation (EU) 2024/1774** — RTS specifying ICT risk management tools, methods, processes, policies, and the simplified ICT risk management framework (access control, cryptography, change control, network security, vulnerability handling, physical security).
- **Commission Delegated Regulation (EU) 2024/1772** — RTS specifying criteria and materiality thresholds for classifying ICT-related incidents and cyber threats.
- **Commission Implementing Regulation (EU) 2024/2956** — ITS establishing standard templates for the mandatory **Register of Information**.
- **Commission Delegated Regulation (EU) 2025/301** & **Implementing Regulation (EU) 2025/302** — RTS/ITS on content, timelines (4h/24h initial, 72h intermediate, 1-month final), and templates for major ICT incident reporting and voluntary significant cyber threat notifications.
- **Commission Delegated Regulation (EU) 2025/532** — RTS specifying elements to determine and assess when subcontracting ICT services supporting critical or important functions (CIF).
- **Commission Delegated Regulation (EU) 2025/1190** — RTS specifying Threat-Led Penetration Testing (TLPT) criteria, scoping, pooled testing, tester independence, and closure attestations.
- **ECB TIBER-EU Framework** (*Threat Intelligence-Based Ethical Red-Teaming*) — Operational baseline for DORA TLPT execution and Control Team (White/Red/Blue) live-production risk safeguards.

### Category Traceability
| Category | Cards | DORA Pillar & Articles |
| :--- | :---: | :--- |
| DORA ICT Governance & Risk Framework | 9 | Pillar 1 — Art. 5–8, 13, 16 · RTS (EU) 2024/1774 |
| DORA Protection, Continuity & Recovery | 9 | Pillar 1 — Art. 9–14 · RTS (EU) 2024/1774 |
| DORA Incident Management & Reporting | 9 | Pillar 2 — Art. 17–23 · RTS 2024/1772 · RTS/ITS 2025/301–302 |
| DORA Resilience Testing & TLPT | 9 | Pillar 3 — Art. 24–27 · RTS (EU) 2025/1190 · TIBER-EU |
| DORA Third-Party ICT Risk & Contracts | 12 | Pillar 4 — Art. 28–44 · ITS 2024/2956 · RTS 2025/532 |
| DORA Threat Intelligence & Information Sharing | 6 | Pillar 5 — Art. 19(2), Art. 45 · RTS 2025/301 |

---

## 5. NIS2 Critical Infrastructure (`nis2` — 54 Cards, 6 Categories)

**Scope**: EU-wide cybersecurity risk management, incident reporting, supply-chain security, OT/IT resilience, and executive accountability for essential and important entities across Annex I & II sectors.

### Primary Legal & Technical Sources
- **NIS2 Directive**: **Directive (EU) 2022/2555** of the European Parliament and of the Council of 14 December 2022 on measures for a high common level of cybersecurity across the Union (specifically Art. 3 scope, Art. 12 CVD, Art. 20 governance & executive liability, Art. 21(2)(a–j) risk-management measures, Art. 22 EU coordinated supply-chain risk assessments, Art. 23 incident reporting, Art. 26–27 jurisdiction & entity registry, Art. 32–34 supervision & enforcement).
- **Commission Implementing Regulation (EU) 2024/2690** (17 October 2024) — Binding technical and methodological requirements across **13 risk-management domains** and quantitative significance thresholds for incident notification.
- **ENISA Technical Implementation Guidance** — Practical interpretation, evidentiary examples, and international standard crosswalks for Implementing Regulation (EU) 2024/2690 ([enisa.europa.eu](https://www.enisa.europa.eu/)).

### National & Supporting Technical Standards
- **Finland's Cybersecurity Act — Kyberturvallisuuslaki (124/2025)** & **Traficom NCSC-FI (Kyberturvallisuuskeskus)** guidance — Contextual reference for Finnish terminology and supervisory practices while keeping scenarios applicable EU-wide.
- **ISO/IEC 27001:2022** — Asset management, HR security, secure development, cryptography, and access control baselines.
- **ISO 22301** — Business continuity management, degraded-mode operations, and crisis exercises.
- **IEC 62443** — Industrial automation and control systems (OT/ICS/SCADA) network zoning and remote maintenance security.

### Category Traceability
| Category | Cards | NIS2 Articles & Domains |
| :--- | :---: | :--- |
| NIS2 Governance, Scope & Accountability | 8 | Art. 3, 20, 21(2)(g,i), 26–27, 32–34 · Reg. 2024/2690 (Domains 1, 8) |
| NIS2 Risk Analysis, Assets & Secure Lifecycle | 10 | Art. 12, 21(2)(a,e,f) · Reg. 2024/2690 (Domains 1, 5, 6, 9) |
| NIS2 Supply Chain & Third-Party Security | 8 | Art. 21(2)(d), Art. 22 · Reg. 2024/2690 (Domain 4) |
| NIS2 Access, Cryptography & Network/OT Defense | 10 | Art. 21(2)(g,h,i,j) · Reg. 2024/2690 (Domains 7, 10, 11) · IEC 62443 |
| NIS2 Incident Detection, Handling & Reporting | 10 | Art. 21(2)(b), Art. 23 · Reg. 2024/2690 (Domains 2, 13) |
| NIS2 Business Continuity, Physical & Crisis Resilience | 8 | Art. 21(2)(c) · Reg. 2024/2690 (Domains 3, 12) · ISO 22301 |

---

*Last verified: November 2026.
