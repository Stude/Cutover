# Changelog

All notable changes to **Cutover: The SaaS Migration Threat Game** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-13

### Added
- **108 Bilingual Threat Modeling Cards** across 10 SaaS, Cloud, and AI domains (`cards.csv` / `app/data/cards.json`) with unified 330×210 transparent WebP illustrations and symmetric `card_back.webp`.
- **Built-in Compliance & AI Presets**: OWASP Top 10:2025 Web & App Security, OWASP Top 10 for LLM Applications (`en`/`fi`/`la`), DORA Financial Sector Resilience, and NIS2 Critical Infrastructure, with regulatory references documented in [docs/PRESET_SOURCES.md](docs/PRESET_SOURCES.md).
- **In-Game Custom Cards & Fair Quota Redistribution**: Players and facilitators can create custom threats on the fly (`+ New Threat Card`), and the dealing engine redistributes unused group quota slots without duplicates.
- **Zero-Knowledge Privacy Mode (Default)** with optional server sync (`ALLOW_SERVER_SYNC`) and mandatory client-side Web Crypto AES-256-GCM E2EE (`crypto.js`) using per-player HKDF-SHA256 subkeys.
- **Envelope Encryption at Rest**: AES-256-GCM with PBKDF2-HMAC-SHA256 (600,000 iterations + `_PBKDF2_SEMAPHORE`) and HKDF-SHA256 with AAD context binding.
- **Facilitator Dashboard, Showcase Mode & Rich Sticky Notes**: Live progress tracking, LAN clock-synchronized workshop timer, offline JSON merge, draft-preserving note editor with post-submit `P1–P3` priority and `@owner` editing, and Markdown/JSON exports.
- **WCAG 2.2 AA Accessibility**: Okabe-Ito colorblind-safe palette with 15 unique geometric symbols, keyboard navigation, radial Triage Wheel (`W`) with active card side-preview, `prefers-reduced-motion`, and `forced-colors` support.
- **REST API & Verification Suite**: Complete OpenAPI 3.1 specification ([docs/openapi.yaml](docs/openapi.yaml), 23 paths including `HEAD` and all 28 `error_code` values), Python `unittest` + Vitest JSDOM unit suites, and 3-browser Playwright E2E suite (`make test-e2e` / `make test-e2e-headed`).
- **Hardened Container & Supply-Chain Security**: Minimal `FROM scratch` multi-stage container (`Dockerfile`), 100% SHA-pinned GitHub Actions workflows, and automated CycloneDX SBOM generation (`release.yml`).
- **Cost-Optimized Google Cloud Deployment**: OpenTofu (`infra/`) for Cloud Run (`min=0`, `max=1`, `256Mi`), GCS 7-day automatic TTL (`soft_delete=0`), `invoker_iam_disabled` / `invoker_members`, `budget_currency_code`, [docs/CLOUD_DEPLOYMENT.md](docs/CLOUD_DEPLOYMENT.md), and [infra/terraform.tfvars.example](infra/terraform.tfvars.example).
