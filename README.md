# Cutover: The SaaS Migration Threat Game

An open-source, interactive threat modeling game designed specifically for cloud migrations, SaaS adoption, and enterprise AI integrations. Inspired by the [OWASP Cornucopia](https://owasp.org/www-project-cornucopia/) card game format.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/Stude/Cutover/actions/workflows/ci.yml/badge.svg)](https://github.com/Stude/Cutover/actions/workflows/ci.yml)
[![Python 3.14+](https://img.shields.io/badge/Python-3.14%2B-blue.svg)](https://www.python.org/)
[![Minimal Dependencies](https://img.shields.io/badge/Dependencies-Minimal%20(1--2%20Python%20pkgs)-orange.svg)](requirements.txt)

> [!NOTE]
> **Open Source Project**: Cutover is a self-hosted, open-source threat modeling tool licensed under the [MIT License](LICENSE). It is maintained on a best-effort basis—issues, feedback, and pull requests are welcome, and you are warmly invited to fork, adapt, and build upon the application and threat decks for your own workshops.
>
> **Device & Browser Compatibility**: The application is strictly designed and optimized for **desktop and laptop computers** with a physical keyboard and mouse/trackpad. Chrome-, WebKit-, and Firefox-based desktop browsers are supported, with manual testing conducted primarily on Chrome-based browsers. Mobile/tablet touch drag-and-drop gestures are intentionally out of scope.
>
> **Live Demo**: Try Cutover directly in your desktop browser at **[https://cutover-saas-game-qfvgal5vda-lz.a.run.app](https://cutover-saas-game-qfvgal5vda-lz.a.run.app)** (Zero-Knowledge privacy mode by default; no account or installation required). Because the service scales to zero when there is no traffic, the initial startup may take a moment, after which it should respond with normal web application latency.
>
> **Architecture, Cloud & API Docs**: See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/CLOUD_DEPLOYMENT.md](docs/CLOUD_DEPLOYMENT.md), [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), and [docs/openapi.yaml](docs/openapi.yaml).

---

| Player Workspace (Dark Mode) | Radial Triage Wheel (`W` — Orbital Classification) |
|---|---|
| ![Cutover Player Workspace in Dark Mode showing triaged cards and WebP artwork](docs/screenshots/workspace-dark.png) | ![Cutover Radial Triage Wheel showing the active threat card alongside orbital triage buckets in Dark Mode](docs/screenshots/triage-wheel-dark.png) |

| Card Details, Quick Triage & Sticky Notes | Showcase Presentation Mode (Light Mode) |
|---|---|
| ![Cutover Card Details modal with P1/P2 sticky notes and owner badges](docs/screenshots/card-detail-notes-dark.png) | ![Cutover Showcase Presentation Mode in Light Mode with player placements, notes, and prompts](docs/screenshots/showcase-light.png) |

---

## Key Features

- **5 Built-in Presets (Starter Example + Regulatory/OWASP Decks)**: General-purpose **Cutover Core** example starter deck (`108` cards, 10 categories; non-regulatory baseline to use or adapt) plus 1-click standards- and regulation-aligned presets for **OWASP Top 10:2025** (`60`), **OWASP LLM & Agentic AI** (`54`, `en`/`fi`/`la`), **DORA Resilience** (`54`), and **NIS2 Infrastructure** (`54`) — see [Preset Sources & Traceability](docs/PRESET_SOURCES.md).
- **Accessible by Design (WCAG 2.2 AA)**: Dark & light themes, Okabe-Ito colorblind-safe palette with 15 unique geometric symbols, full keyboard navigation (`← / → / ↑ / ↓`, `Space / H`, `Enter / Z`, `1–9` / `0`, `W` for Radial Triage Wheel, `Esc`), and `<dialog>` focus trapping.
- **Sticky Notes, Draft Protection & Custom Threat Cards**: Participants and facilitators can create on-the-fly custom cards (`+ New Threat Card`), preserve unsaved note drafts across triage changes, and edit priority (`▲ P1`, `◆ P2`, `● P3`) and `@owner` badges after posting.
- **Zero-Knowledge Privacy Mode (Default) + Optional E2EE Cloud Sync**: By default (`DEFAULT_SERVER_SYNC=false`), answers stay strictly in participants' browsers and merge offline client-side. Opt-in server sync enforces mandatory Web Crypto **AES-256-GCM E2EE** with per-player HKDF-SHA256 subkeys.
- **Facilitator Superpowers**: Showcase full-screen mode, LAN SNTP-synchronized workshop timer, 10 mythological avatars, must-triage card pinning with fair dealing, and portable Markdown / Master JSON exports.
- **Full Multi-Language Support (`1–N`)**: Configurable `SUPPORTED_LANGUAGES` (default `en,fi`; Latin `la` included as a non-bilingual reference/test locale).
- **Cost-Optimized Google Cloud Deployment**: OpenTofu configuration (`infra/`) for Cloud Run Gen 1 (`min=0`/`max=1`, `256Mi`), GCS 7-day automatic TTL, and Denial-of-Wallet safeguards.

---

## Guides & Documentation

| Guide | Purpose |
|---|---|
| **[Facilitator's Playbook](docs/FACILITATOR_GUIDE.md)** | Step-by-step guide to running focused (60–90 min) or half-day threat modeling workshops |
| **[Google Cloud Deployment Guide](docs/CLOUD_DEPLOYMENT.md)** | Complete OpenTofu setup, remote state, access control, custom domain & budget recipes + [infra/terraform.tfvars.example](infra/terraform.tfvars.example) |
| **[Preset Sources & Traceability](docs/PRESET_SOURCES.md)** | Scope of the Core starter example deck plus OWASP and EU regulatory mappings (DORA, NIS2, AI Act) |
| **[Custom Decks Guide](docs/CUSTOM_DECKS.md)** | JSON & CSV schemas, examples, and CLI deck validation |
| **[Technical Architecture](docs/ARCHITECTURE.md)** | System design, cryptography, dealing algorithm, and key architectural trade-offs |
| **[Threat Model](docs/THREAT_MODEL.md)** | STRIDE analysis, trust boundaries, and E2EE vs. server-envelope visibility |
| **[OpenAPI 3.1 Specification](docs/openapi.yaml)** | 1:1 machine-readable REST API contract and error codes |
| **[Security Policy](SECURITY.md)** & **[Privacy Policy](docs/PRIVACY.md)** | Cryptographic overview, vulnerability reporting, zero-cookies & GDPR Art. 17 erasure |
| **[Contributing](CONTRIBUTING.md)** & **[Changelog](CHANGELOG.md)** | Development workflow, deck contributions, and v1.0.0 release notes |

---

## Quickstart: Running Locally

No npm or frontend build chain required. Cutover uses Python's standard library HTTP server plus `cryptography`:

```bash
# 1. Clone the repository
git clone https://github.com/Stude/Cutover.git
cd Cutover

# 2. Install minimal Python runtime dependencies
make install

# 3. Launch server (or use `make run-https` for auto-generated self-signed local TLS)
make run
```

Open **[http://localhost:8080](http://localhost:8080)** (or **[https://localhost:8080](https://localhost:8080)**). See [.env.example](.env.example) for environment configuration (`HOST`, `PORT`, `STORAGE_TYPE`, `ALLOW_SERVER_SYNC`, `SUPPORTED_LANGUAGES`, `DEFAULT_LANGUAGE`, `ENABLED_PRESETS`, `RATE_LIMIT_*`, `GAME_TTL_DAYS`).

---

## Developer Workflow & Makefile Commands

```bash
make help
```

| Command | Description |
|---|---|
| `make install` / `make install-dev` | Creates `.venv` and installs runtime (`requirements.txt`) or dev/lint/SAST dependencies. |
| `make run` / `make run-https` | Launches local HTTP or self-signed HTTPS server on port `8080`. |
| `make test` / `make coverage` | Runs Python (`unittest`) + JS (`vitest`) test suites and generates `coverage.xml` & `coverage/lcov.info`. |
| `make test-e2e` / `make test-e2e-headed` | Runs desktop Playwright E2E tests headless (3 browsers) or visibly in a live window (`E2E_BROWSER`, `E2E_SLOW_MO`). |
| `make lint` / `make security` | Runs `flake8` + `eslint` and Bandit SAST + Checkov + Trivy scans. |
| `make validate` / `make build-cards` | Validates all decks (`cards.csv`, JSON, presets, templates) + i18n parity, or rebuilds `cards.json`. |
| `make pre-commit` / `make clean` | Runs pre-commit hooks across all files or removes caches and local ephemeral sessions. |
| `make docker-build` / `make docker-run` | Builds and runs the hardened `FROM scratch` container image locally. |
| `make tofu-init` / `tofu-bootstrap` / `tofu-apply` | Initializes OpenTofu, bootstraps GCP APIs/registries, and deploys to Cloud Run + GCS. |

---

## Google Cloud Deployment with OpenTofu (Quickstart)

For complete step-by-step instructions, prerequisites, remote state, organization-restricted `invoker_members`, custom domains, budget alerts, and troubleshooting, see **[docs/CLOUD_DEPLOYMENT.md](docs/CLOUD_DEPLOYMENT.md)**.

```bash
cp infra/terraform.tfvars.example infra/terraform.tfvars   # set project_id
make tofu-init
make tofu-bootstrap
make tofu-apply
```

### Accessing the Game After Deployment

Once deployment completes, Cloud Run provisions a managed HTTPS endpoint:

```
https://<service-name>-<hash>-<region-code>.a.run.app
```

Retrieve the URL anytime with:

```bash
tofu -chdir=infra output service_url
```

Participants connect in modern desktop browsers with zero accounts, logins, or VPNs using tokenized links (`/#player:<game_id>:<token>`).

---

## REST API Overview

Full request/response schemas and all 28 `error_code` values are defined in **[docs/openapi.yaml](docs/openapi.yaml)**.

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /api/health` | — | Service health, storage mode, loaded card count, and version |
| `GET /api/config` | — | Public instance config, languages, avatars, prompts, and preset summaries |
| `GET /api/cards` | — | Core 108-card deck and category metadata |
| `GET /api/decks/presets` / `/{preset_id}` | — | List built-in presets or fetch a specific preset deck |
| `POST /api/games` | — | Create workshop session, deal cards, and return `master_token` + `player_links` |
| `POST /api/games/{id}/unlock` | Password / Token | Unlock and decrypt facilitator dashboard |
| `GET /api/games/{id}` | `X-Master-Token` | Fetch live facilitator dashboard state (with ETag `304`) |
| `POST /api/games/{id}/master-state` | `X-Master-Token` | Persist facilitator handled flags, notes, and custom cards |
| `POST /api/games/{id}/delete` | `X-Master-Token` | Permanently erase game and all encrypted records (GDPR Art. 17) |
| `GET / POST /api/games/{id}/timer` | `—` / `X-Master-Token` | Fetch or control LAN-synchronized workshop countdown timer |
| `GET /api/games/{id}/player` | `X-Player-Token` | Fetch player's dealt cards and group triage buckets |
| `POST /api/games/{id}/player/triage` | `X-Player-Token` | Save mandatory client-side AES-256-GCM E2EE triage state |
| `POST /api/games/{id}/player/avatar` | `X-Player-Token` | Update player mythological avatar selection |

---

## Running Tests

The unit and JSDOM suites require no network access:

```bash
make test                  # Python unittest + Vitest JSDOM
npx playwright install     # One-time browser binary download (required for E2E)
make test-e2e              # Headless desktop E2E across Chromium, Safari (WebKit), and Firefox
make test-e2e-headed       # Watch E2E tests live in a browser window (override: E2E_BROWSER, E2E_SLOW_MO)
```

---

## Known Limitations & Architectural Reflections

### Known Limitations

- **Card Ownership & Triage Exclusivity**: Each dealt card belongs to exactly one participant (zero-duplicate invariant), and **only the participant who received the card** can assign or move it into a triage bucket (or return it to hand). Other participants and the facilitator can inspect any card, mark cards `Handled`, add or edit sticky notes (`P1–P3` / `@owner`), and create custom threat cards, but cannot reclassify another player's dealt card into a different column.
- **Triage Interaction Model**: Dragging a card opens the fullscreen Radial Triage Wheel overlay rather than dropping directly onto columns behind it. Cards are classified via the Triage Wheel (drag or `W`), the `Move to...` dropdown, Card Details pills, or keys `1–9` (`0` = back to hand), and reordered within a column using the `▲ / ▼` arrow buttons.
- **Desktop Workstation Only**: Intentionally designed for Chrome-, WebKit-, and Firefox-based desktop/laptop browsers with keyboard and mouse/trackpad (manual testing is conducted primarily on Chrome-based browsers); mobile/tablet touch drag-and-drop and PWA/offline service workers are out of scope.
- **Single-Instance Cost Ceiling (`max_instances = 1`)**: Cloud Run is capped to one instance to guarantee near-€0 billing bounds; rate-limit counters, the PBKDF2 semaphore, and the 3-second GCS write-through cache live in process memory.
- **E2EE Key Recovery**: In opt-in Cloud Sync mode, the 256-bit E2EE root key exists only in URL hash fragments and browser `sessionStorage`. If both the active session and recovery link are lost, synced player ciphertexts are permanently unrecoverable by design.
- **Zero-Knowledge Offline Merge & Ephemeral Retention**: The default Zero-Knowledge mode requires players to export JSON files for client-side merging. Cloud sessions expire permanently after `GAME_TTL_DAYS` (default 7 days, `soft_delete = 0`) and browser `localStorage` expires after 24 hours; custom category names edited in the wizard are shared identically across languages.

### Zero-Dependency Vanilla Frontend — Honest Reflection

Building an interactive multi-view web application in vanilla HTML, CSS, and ES2022 JavaScript without frontend frameworks or runtime npm libraries is **not the most productive or efficient engineering approach**. This choice was a deliberate experiment to evaluate the practical pitfalls of a zero-dependency frontend compared to a modern framework and its transitive npm dependency tree ("dependency jungle"):

- **Pro (`+`) — Direct Code Visibility**: Crystal-clear, direct visibility into every single line of code running in the browser — zero hidden framework magic, zero build/transpile indirection, and zero runtime npm supply-chain surface.
- **Con (`−`) — Dramatically More Code to Write & Review**: **Vastly more custom code to write, test, maintain, and review** (manual DOM updates, state reconciliation, event delegation registries, modal focus trapping, draft preservation, accessibility wiring, and custom wheel/keyboard handling that established UI frameworks normally handle out of the box).
- **Deliberate Exceptions to Zero-Dependency**: Pure zero-dependency was intentionally set aside in two areas where security and engineering quality take precedence:
  - **Backend Cryptography (`cryptography`)**: Hand-rolling cryptography is unsafe, so server-side AES-256-GCM AEAD, PBKDF2-HMAC-SHA256, HKDF-SHA256, and local TLS rely on the audited OpenSSL-backed `cryptography` package (plus `google-cloud-storage` on GCP).
  - **Development & Testing Tooling (`Vitest`, `Playwright`, `ESLint`, `flake8`, `Bandit`, `Checkov`, `Trivy`)**: Building test harnesses alongside the application—or compromising on rigorous automated testing and security scanning—is counterproductive, so proven dev-only verification tools are used outside the production runtime.

See [docs/ARCHITECTURE.md §3.5–3.6](docs/ARCHITECTURE.md#35-architectural-decisions-and-trade-offs) for the full technical analysis.

---

## Author & Acknowledgments

- **Author & Project Creator**: **Tuukka Lahti**
- **AI Collaboration & Development**: Transparently co-developed, engineered, and designed with the assistance of **Google Gemini** and **Google DeepMind Antigravity**.
- **Inspiration**: Concept and workshop mechanics inspired by the [OWASP Cornucopia](https://owasp.org/www-project-cornucopia/) threat modeling framework.

---

## License

This project is open-source and licensed under the [MIT License](LICENSE) &copy; 2026 **Tuukka Lahti**.
