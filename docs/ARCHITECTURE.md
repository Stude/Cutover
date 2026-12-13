# Architecture & Security Specification

This document provides a comprehensive technical overview of **Cutover: The SaaS Migration Threat Modeling Game**, detailing its system design, cryptographic safeguards, card dealing algorithms, Google Cloud deployment model, and cost-optimization mechanisms.

---

## 1. System Overview

The application is an OWASP Cornucopia-style collaborative threat modeling tool specifically designed for SaaS adoptions, cloud migrations, and enterprise AI integrations.

### 1.1 Target Devices & Architectural Scope Boundaries

- **Desktop & Laptop Focus**: Cutover is intentionally designed and optimized for desktop browsers with physical screens, keyboards, and mouse/trackpad pointers. Chrome-, WebKit-, and Firefox-based browsers are supported (on macOS, Linux, and Windows), with manual testing conducted primarily on Chrome-based browsers.
- **Mobile & Touchscreen Exclusion**: Mobile phones, tablets, and touch-only devices are intentionally outside the project scope. Focusing on desktop workstations avoids third-party touch polyfills, keeps the vanilla JavaScript footprint minimal, and matches workshop environments where facilitators present on large displays and participants triage threats on laptops.

```mermaid
flowchart TD
    subgraph Clients["Clients (Browsers)"]
        Facilitator["Workshop Facilitator (Master Dashboard)"]
        Player1["Player 1 View (Alice - Devs)"]
        Player2["Player 2 View (Bob - PMs)"]
    end

    subgraph App["Application Server (Cloud Run / Local)"]
        Router["HTTP Server / SPA Router"]
        API["REST API (/api/*)"]
        Dealer["Card Dealing Engine (app/dealer.py)"]
        Crypto["Crypto & Rate Limiting (app/security.py)"]
    end

    subgraph Storage["Storage Layer"]
        LocalFS["Local Filesystem (./data/games/*.json)"]
        GCS["Google Cloud Storage (gs://.../games/*.json)"]
        TTL["7-Day Auto-Purge Lifecycle"]
    end

    Facilitator -->|POST /api/games| Router
    Player1 -->|GET /api/games/:id/player + X-Player-Token| Router
    Player2 -->|GET /api/games/:id/player + X-Player-Token| Router

    Router --> API
    API --> Dealer
    API --> Crypto
    Crypto --> Storage
    GCS -.-> TTL
```

---

## 2. Card Dealing Algorithm

The dealing engine (`app/dealer.py`) implements a deterministic, fair, and constraint-based distribution algorithm:

1. **Zero Duplicate Invariant**: No card is ever dealt to more than one player in the entire game.
2. **Category Scoping**: Each group only receives cards belonging to categories assigned to that group by the facilitator.
3. **Player Fairness & Remainder Handling**: The configured deck size ($D$) is divided equally across all players ($P$):
   $$\text{cards\_per\_player} = \lfloor D / P \rfloor$$
   When $D$ is not evenly divisible by $P$, the remaining $R = D \bmod P$ cards are either distributed evenly (one additional card to the first $R$ participants) or retained in the undealt workshop reserve deck, ensuring exact quota fairness.
4. **Category Balance**: Within each group, cards are drawn across assigned categories using round-robin sampling to ensure maximum balance.
5. **Finite Capacity & Quota Redistribution**: If a group's selected categories contain fewer available cards than its quota, all available cards are dealt without raising errors or creating duplicates, and any unused deck slots are redistributed round-robin (`_redistribute_unused_quota`) to groups that still have eligible cards.
6. **Facilitator Must-Triage Card Pinning**: Facilitators can specify fixed mandatory threat cards (`forced_card_ids`) for individual groups. The engine assigns these cards before random dealing and decrements group quotas accordingly, guaranteeing targeted threats reach the intended teams while preserving the zero-duplicate invariant.
7. **Cryptographic System Entropy**: Runtime unseeded card distribution and avatar shuffling utilize operating-system cryptographic randomness (`secrets.SystemRandom()`), while deterministic automated unit tests utilize an explicit `seed` parameter via `random.Random(seed)`.

---

## 3. Security & Zero-Trust Isolation

### 3.1 Encryption at Rest (AES-256-GCM AEAD)
Games stored in Google Cloud Storage or local disk are encrypted at rest using industry-standard **AES-256-GCM** authenticated encryption:
- **Master Game Record**: Encrypted using a 256-bit AES key derived from the workshop master password via **PBKDF2-HMAC-SHA256** with 600,000 iterations (configurable) and a 16-byte random salt.
- **Player Packages & Facilitator Live State (Boundary)**: Player triage sync (`POST /api/games/:id/player/triage`) strictly enforces client-side zero-knowledge 256-bit AES-GCM E2EE (plaintext downgrades rejected with HTTP 400) wrapped in server-side AES-256-GCM AEAD envelopes. Game creation bundles and facilitator `encrypted_master_state` use server-side AES-256-GCM AEAD with **RFC 5869 HKDF-SHA256** key derivation. When a custom or preset card deck is uploaded for a game, its card definitions (`deck_cards`) are stored exclusively inside these AES-256-GCM encrypted envelopes rather than in plaintext on disk or GCS.
- **Authenticated Additional Data (AAD)**: Every encrypted payload explicitly binds the contextual `game_id` and domain purpose via `make_envelope_aad(game_id, purpose)` (`{game_id}:{purpose}` + `|{version}|{kdf}[|{iters}]`, with purposes `master_pw`, `master_token`, `master_state`, `deck`, and `player:<thash>`), cryptographically guaranteeing that ciphertexts cannot be copied, transplanted, or replayed across different games, purposes, or player slots.
- **Random Nonce & Authentication Tag**: Every encrypted payload generates a fresh 12-byte cryptographically secure random nonce (`os.urandom(12)`) and produces a 16-byte GCM authentication tag, ensuring that any ciphertext tampering is immediately detected.

### 3.2 Token-Based Player Isolation & Brute-Force Defense
- **High-Entropy Game IDs**: Game identifiers (`game_id`) contain 128 bits of cryptographic randomness (`secrets.token_urlsafe(16)` producing a 22-character Base64URL string), yielding $2^{128} \approx 3.4 \times 10^{38}$ states.
- **Unguessable Player Tokens**: Players do not require master passwords. Each player receives an unguessable 128-bit secret token (`secrets.token_hex(16)` producing a 32-character hex string), yielding $16^{32} = 2^{128} \approx 3.4 \times 10^{38}$ combinations.
- **Brute-Force Feasibility**: Even an adversary submitting 1,000,000 requests per second across the Internet would require approximately $1.08 \times 10^{25}$ years to scan the token space—billions of times longer than the age of the universe.
- **Dual-Tier O(1) Token Bucket Rate Limiting**: Password unlock attempts and failed token probes are strictly throttled via an `OrderedDict`-backed LRU-bounded Token Bucket authentication limiter (`RATE_LIMIT_AUTH_PER_MIN=20`, max 2,000 tracked IPs, returning HTTP 429), while valid token-authenticated workshop reads/saves and polling use a separate session limiter (`240 req/min/IP`) so 10–25 participants behind a single corporate NAT gateway never collide with brute-force throttles.
- **Hashed Token Indexing**: Player tokens are hashed with SHA-256 before storage keys are indexed, preventing token disclosure through storage dumps.
- **Isolated Payload Scoping**: When a player requests their workspace (`GET /api/games/{id}/player` with `X-Player-Token`), the server decrypts and returns **only** that specific player's cards and group buckets. Other players' cards and facilitator administration controls are strictly withheld. Player tokens are transmitted strictly via `X-Player-Token` headers rather than URL paths to prevent edge proxy log exposure.

### 3.3 HTTP Security Headers & Cross-Origin Isolation
The server strictly enforces modern defense-in-depth security headers across all endpoints:
- **Same-Origin CORS by Default**: Cross-origin requests are denied by default (`Access-Control-Allow-Origin` is only emitted when explicitly permitted via `CORS_ALLOWED_ORIGINS`, preventing unauthorized origins from accessing game sessions).
- **Content-Security-Policy (CSP)**: `default-src 'self'; script-src 'self'; script-src-elem 'self'; script-src-attr 'none'; style-src 'self'; style-src-elem 'self'; style-src-attr 'none'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none';` (plus `upgrade-insecure-requests;` on HTTPS connections).
- **Permissions-Policy**: Restricts browser features: `geolocation=(), microphone=(), camera=(), payment=(), usb=(), browsing-topics=(), autoplay=(), display-capture=()`.
- **Cross-Origin-Opener-Policy (COOP)**: `same-origin` to isolate the browsing context.
- **Cross-Origin-Embedder-Policy (COEP)**: `require-corp` to enforce cross-origin isolation.
- **Cross-Origin-Resource-Policy (CORP)**: `same-origin` to prevent resource theft.
- **Clickjacking & MIME Protection**: `X-Frame-Options: DENY` and `X-Content-Type-Options: nosniff`.
- **HSTS**: `Strict-Transport-Security: max-age=31536000; includeSubDomains` automatically emitted on HTTPS connections.
- **Cache-Control**: `no-store, no-cache, must-revalidate, max-age=0` enforced on all dynamic API endpoints.

### 3.4 Zero-Knowledge Privacy Mode & Configurable Response Storage
By default, Cutover treats external and 3rd-party hosting environments as untrusted:
- **Default Local-Only (Zero Cloud Storage of Answers)**: Newly created games have `allow_server_sync: False` by default (`DEFAULT_SERVER_SYNC=false`). Player card placements, triage categories, and vulnerability notes are stored **strictly in the participant's browser** (LocalStorage / memory) and are never transmitted to or stored on the server.
- **Server-Side Enforcement**: When server sync is disabled for a game or instance, attempts to post triage data (`POST /api/games/:id/player/triage`) or facilitator master notes (`POST /api/games/:id/master-state`) are immediately rejected with **HTTP 403 Forbidden**. The facilitator UI automatically falls back to secure 24-hour browser local storage (`cutover_fac_local_state_<gameId>`).
- **Master Server Switch**: The environment variable `ALLOW_SERVER_SYNC=false` can be configured on the server (or in OpenTofu / Cloud Run environment) to completely forbid triage data and notes persistence across all games on the instance.
- **Opt-in Facilitator Toggle**: In trusted private enterprise deployments where centralized live metrics are desired, the facilitator can explicitly check *"Store player responses on server (cloud sync)"* during game creation.
- **Truthful UI State**: When server sync is disabled, the player workspace clearly displays *Local session (no cloud sync)* with export reminders, rather than falsely displaying cloud sync indicators. Facilitator dashboards adapt to show privacy-mode indicators, guiding participants to consolidate results via the offline *Merge Results* tool.
- **Privacy, Cookies & GDPR Architecture**: Fully detailed in [PRIVACY.md](PRIVACY.md). Cutover uses 0 HTTP cookies (`Set-Cookie`), utilizes technical Web Storage only (ePrivacy Art. 5(3)), enforces 7-day TTL destruction (`created_at + 7 days`), provides one-click browser storage purge, and implements GDPR Art. 17 Right to Erasure via `POST /api/games/:id/delete`.
- **Search Engine Isolation**: The application serves `/robots.txt` (`Disallow: /`), injects the `X-Robots-Tag: noindex, nofollow, noarchive` HTTP header on all responses, and declares `<meta name="robots" content="noindex, nofollow, noarchive">` in `index.html`.

### 3.5 Architectural Decisions and Trade-Offs
Cutover's architecture prioritizes predictable near-€0 operating costs, Zero-Knowledge privacy defaults, a minimal dependency footprint, and desktop workshop ergonomics:

- **Strict Content Security Policy (Zero `'unsafe-inline'`)**:
  Cutover enforces `script-src 'self'`, `script-src-attr 'none'`, `style-src 'self'`, `style-src-elem 'self'`, and `style-src-attr 'none'`. All layout and component styles reside in external modular stylesheets under `app/static/css/` (`tokens.css`, `base.css`, `layout.css`, `components.css`, `cards.css`, `views.css`, `modals.css`, `responsive.css`), while dynamic category/bucket colors and Triage Wheel coordinates are applied via CSSOM (`element.style.setProperty` / `hydrateDynamicStyles`) without inline style attributes or inline scripts.
- **Desktop Workstation Focus & Radial Triage Wheel**:
  Standard HTML5 Drag-and-Drop is paired with a keyboard-accessible radial Triage Wheel (`W`, `1–9`, `0`, `Esc`), dropdown selectors, and full keyboard shortcuts without third-party touch polyfills or offline service worker caching complexity.
- **Portable Exports & Adaptive HTTP Polling**:
  Findings export to portable Markdown and Master JSON, and the live facilitator dashboard uses adaptive HTTP polling (`8s` in cloud-sync mode, `60s` in privacy mode, paused when the browser tab is hidden). Omitting WebSockets and managed in-memory caches (such as Redis/Memorystore) avoids recurring infrastructure costs on a single-instance Cloud Run service and preserves air-gap independence and proxy compatibility.
- **Vanilla Web Standards (Zero Frontend Frameworks or Bundlers)**:
  Frontend code uses vanilla ES2022 JavaScript, semantic HTML5, and CSS3 (`@layer tokens`) rather than frameworks such as React, Vue, Svelte, or Tailwind CSS. **Honest trade-off:** building a rich multi-view UI without a framework is **not** the most efficient way to develop software; it was chosen intentionally as an architectural experiment to test the real-world pitfalls of zero-dependency web engineering versus a framework's transitive "dependency jungle".
  - **Pro (`+`) — Direct Code Visibility:** Complete, direct visibility into every executed line of browser code with zero build/transpile indirection or runtime npm supply-chain surface.
  - **Con (`−`) — Dramatically More Code to Write & Review:** Vastly more custom code to write, test, maintain, and **review** (manual DOM updates, state reconciliation, event delegation, focus trapping, draft preservation, and custom wheel/keyboard mechanics).
- **Application-Layer AEAD & Ephemeral GCS Buckets**:
  Application-layer AES-256-GCM AEAD encrypts all game payloads with ephemeral per-workshop keys before they reach GCS, avoiding recurring Cloud KMS and Secret Manager fees without compromising confidentiality. Disabling GCS bucket versioning and access logging ensures that the 7-day TTL lifecycle policy and GDPR Art. 17 Right to Erasure permanently purge workshop data without lingering noncurrent versions or secondary access logs.
- **Transparent Client-Side `localStorage` Retention**:
  Client-side triage state in Zero-Knowledge mode is persisted in `localStorage` with a 24-hour TTL and an explicit *Clear Responses* control rather than storing an obfuscated blob alongside its own key in the same browser origin.
- **Single-Instance Cloud Run Ceiling (`max_instances = 1`)**:
  Capping Cloud Run to `min_instances = 0` and `max_instances = 1` (40 concurrent requests) prevents Denial-of-Wallet billing spikes, keeps operating costs minimal relative to workshop demand, and keeps the 3-second write-through cache and rate limiters coherent without external state stores.
- **Classic Modular `<script>` Architecture**:
  Thirty focused vanilla JS scripts (2 external scripts in `<head>` — `utils.js` and `theme_init.js` to prevent FOUC — plus 28 core modules in `<body>`) keep the HTTP waterfall small and run directly in browsers without bundlers or import maps.
- **Minimal Two-Package Python Runtime**:
  The HTTP server runs on Python's standard library (`http.server`, `ssl`, `json`, `hashlib`, `secrets`), paired with only two production packages: `cryptography` (OpenSSL-backed AES-256-GCM, PBKDF2-HMAC-SHA256, HKDF-SHA256, and X.509 local self-signed TLS) and `google-cloud-storage` (for Cloud Run deployments). Heavy ASGI/WSGI stacks (FastAPI, Uvicorn, Gunicorn) are omitted to avoid transitive dependency bloat while never hand-rolling cryptographic primitives.
- **Managed Cloud Run HTTPS Without Dedicated Load Balancer or Cloud Armor**:
  Cloud Run's built-in managed HTTPS endpoint paired with `max_instances = 1` and application-layer rate limiting bounds both DoS blast radius and billing exposure, avoiding the recurring fixed costs of a Global Load Balancer and Cloud Armor policies that are disproportionate to workshop traffic.
- **Fast Unit/JSDOM CI with Pre-Release Cross-Browser E2E**:
  Python integration tests and Vitest JSDOM unit tests run on every CI push for rapid feedback, while full multi-browser Playwright E2E suites (`make test-e2e` / `make test-e2e-headed`) run locally and prior to releases to avoid browser binary overhead and CI runner flakiness.
- **Self-Contained Quality & Coverage Tooling**:
  Coverage reports (`coverage.xml`, `coverage/lcov.info`) and static analysis run locally and in self-contained CI pipelines without requiring external SaaS accounts or API tokens.
- **Application & Container Distribution Model**:
  Cutover is distributed and deployed as a self-contained web application and container image (`Dockerfile`, Cloud Run, local runner) rather than an importable Python library, so PyPI package publishing is unnecessary.

### 3.6 Known Limitations

The following architectural and gameplay boundaries are known and intentional in v1.0.0:

1. **Card Ownership & Triage Exclusivity (`app/dealer.py`, `app/game_service.py`)**: Each card is dealt to at most one participant (zero-duplicate invariant). **Only the participant who received a card** can classify or move it into a triage bucket (or return it to hand). Other participants and the facilitator can inspect any card, toggle `Handled`, add/edit sticky notes (`P1–P3` / `@owner`), and create custom threat cards, but cannot reclassify another player's dealt card.
2. **Radial Triage Wheel Interaction (`app/static/js/dnd_board.js`)**: Starting a card drag immediately activates the fullscreen `#triage-drag-dock.active` overlay, so cards cannot be dragged directly into columns behind the overlay or drag-reordered within a column. Classification uses the Triage Wheel (drag or `W`), `Move to...` dropdown, Card Details pills, or keys `1–9` (`0` = hand), while intra-column prioritization uses `▲ / ▼` buttons.
3. **Desktop Workstation Scope**: Designed and supported for Chrome-, WebKit-, and Firefox-based desktop browsers with keyboard and mouse/trackpad (with manual testing conducted primarily on Chrome-based browsers); mobile touch drag-and-drop and PWA/offline service workers are excluded.
4. **Single-Instance Cost Ceiling (`max_instances = 1`)**: Cloud Run scales `0 → 1` instance to enforce near-€0 billing bounds; rate-limit buckets, the PBKDF2 semaphore, and the 3-second GCS write-through cache are process-local.
5. **Non-Recoverable E2EE Root Key**: In Cloud Sync mode, the 256-bit E2EE root key resides solely in URL hash fragments and browser `sessionStorage`; losing both the active session and recovery link permanently renders synced player ciphertexts unrecoverable.
6. **Offline Merge & Ephemeral Retention**: Zero-Knowledge mode relies on manual JSON exports for client-side merging. Cloud sessions expire permanently after `GAME_TTL_DAYS` (default 7 days, `soft_delete = 0`), browser `localStorage` expires after 24 hours, and custom category labels edited in the wizard are shared identically across languages.

---

## 4. Google Cloud Cost Optimization & DDoS Defense

Deploying public applications to the cloud carries the risk of denial-of-wallet (DoW) and distributed denial-of-service (DDoS) attacks that drive up billing costs. This architecture eliminates that risk through structural guardrails:

| Vector | Risk in Standard Cloud Deployments | Safeguard in this Architecture |
|---|---|---|
| **Idle Running Cost** | VMs or always-on containers cost $10–$50/month | Cloud Run `--min-instances=0` scales to zero when no requests are active, minimizing idle compute costs. |
| **Compute Auto-Scaling Spike** | Traffic surge scales up 50 containers, ballooning CPU/RAM bill | Cloud Run `--max-instances=1` enforces a strict hard ceiling. |
| **Storage Bloat** | Old sessions accumulate gigabytes over time | Google Cloud Storage Lifecycle Rule automatically deletes all game records after 7 days. |
| **GCS API Operations Spike** | Frequent polling by participants generates billable Class B GET requests | In-memory 3-second write-through TTL cache and 3-second negative 404 cache on Cloud Run (`max_instance_count=1`) cut GCS requests by >90% and block 404 scanning loops while avoiding redundant `blob.exists()` metadata calls. |
| **Client Tab Sleep** | Inactive or backgrounded tabs continue hammering server | `visibilitychange` event listener pauses polling when `document.hidden` is true, resuming on tab reactivation. |
| **Memory DOS** | Giant payloads exhaust server memory | Server enforces `MAX_PAYLOAD_BYTES=262144` (256 KB) and rejects oversized inputs with HTTP 413. |
| **Game Creation Spam** | Malicious bot rapidly creates millions of games | In-memory token bucket rate limiter restricts creations to 10 per minute per IP with HTTP 429. |
| **Free Tier Coverage** | Compute & Storage operations incur micro-charges | Cloud Run grants 2M requests/month free; Cloud Storage grants 5 GB/month free in US regions (`us-central1`, `us-east1`, `us-west1`). In other regions (e.g. `europe-north1`), standard storage costs pennies (~$0.02/GB/month) with 7-day TTL keeping total storage well under 50 MB. |

### 4.1 Client Accessibility & Networking
- **Public Managed HTTPS**: Cloud Run automatically provisions a secure public endpoint (`https://<service-name>-<hash>-<region>.a.run.app`) with Google-managed TLS certificates.
- **Zero Client Footprint**: Workshop participants require no Google accounts, logins, VPNs, or client-side software. The single-page app functions directly in modern browsers.
- **Browser Compatibility**: Chrome-, WebKit-, and Firefox-based desktop browsers are supported, with manual testing conducted primarily on Chrome-based browsers.
- **Tokenized Player Routing**: Facilitators distribute isolated, tokenized player URLs using client-side URL fragments (`/#player:<game_id>:<token>`), preventing secret tokens from appearing in HTTP request paths or proxy logs.
- **Custom Domain Ready**: Custom enterprise domains (e.g., `https://threats.mycompany.com`) can be mapped directly via OpenTofu (`custom_domain` variable in `infra/`; see [CLOUD_DEPLOYMENT.md](CLOUD_DEPLOYMENT.md)) with automated Google-managed SSL/TLS certificates.

### 4.2 Real-Time Workshop Synchronization & Frontend Polish
- **LAN Clock Synchronization (SNTP Compensation)**: Timers synchronize across all participants via server-anchored timestamps and client offset calculations (`client_offset = server_time - local_now`). This ensures that the countdown timer and expiration alarms trigger simultaneously on all devices across the workshop, regardless of local laptop clock drift.
- **Mythological Animal Deity Avatars**: Players are randomly assigned one of 10 consistent mythological animal avatars rooted in world mythologies (Fenrir, Garuda, Anubis, Qilin, Kitsune, Quetzalcoatl, Huginn, Phoenix, Baku, Sobek). Avatars render via crisp 256×256 `.webp` illustrations harmonious across both dark and light themes.
- **Card Visual Hierarchy & Legibility**: Threat cards use a single top-left index and balanced 330×210 (@3x landscape) transparent accent illustrations to maximize space for readable threat descriptions and enterprise risk context.

---

## 5. Storage Backend Abstraction

The storage layer (`app/storage/`) defines an abstract interface `StorageBackend`:
- **`LocalFileStorage`**: Used for local single-machine runs and offline testing. Stores encrypted records under `./data/games/` with JSON envelopes and automatic TTL expiration.
- **`GoogleCloudStorage`**: Connects to Google Cloud Storage using the official `google-cloud-storage` client library, integrating directly with Cloud Run Workload Identity or Google Application Default Credentials (ADC) without credentials in code.

---

## 6. Static Media, Caching & Operational Architecture

Card artworks and media assets are organized under `card_assets/`:
- **`card_assets/images/`**: 115 WebP card assets (108 transparent 330×210 @3x card artwork illustrations `card_001.webp`–`card_108.webp`, 6 `preset_*.webp` thumbnails, and the symmetric card back `card_back.webp`, 384×538 px WebP).
- **Secure Runtime Serving**: The application server exposes `/card_assets/*` with path-traversal prevention (`serve_safe_path`), MIME verification supporting `.png` and `.webp`, ETag validation (`304 Not Modified`), and modern cache headers (`Cache-Control: public, max-age=604800, immutable`).
- **In-Memory Static RAM Caching**: Critical static assets (`cards.json`, `app/static/css/*.css`, frontend modules) are cached in memory on Cloud Run, eliminating redundant disk I/O and maximizing responsiveness under traffic spikes.
- **Reverse Proxy & Client IP Auditing**: `TRUSTED_PROXY_HOPS` ensures accurate client IP extraction behind Google Cloud Run and Google Frontend (GFE) reverse proxies, feeding the token-bucket rate limiter.
- **Structured JSON Logging**: On Cloud Run, application logs are output as structured JSON (`LOG_FORMAT=json`) with automated player token redaction (`/player/[REDACTED]`), supporting fast Cloud Logging queries and zero PII leaks.
- **Regional Sovereignty vs. Cost Tier**: Deploying to `europe-north1` (Hamina, Finland) ensures full EU data sovereignty and GDPR compliance (~0.01–0.05 EUR/month GCS micro-charges); GCS Always Free Tier storage quotas apply in US multi/regions (`us-central1`, `us-east1`, `us-west1`).

---

## 7. Client Hardware & Integration Architecture

- **Desktop & Laptop Workstation Focus**: Cutover is intentionally targeted at desktop and laptop environments (Chrome-, WebKit-, and Firefox-based browsers supported; manual testing conducted primarily on Chrome-based browsers) using physical keyboards and mouse/trackpad pointers.
- **Intentional Omission of Touch Drag & Drop**: Standard HTML5 Drag-and-Drop is utilized without third-party polyfills or touch event emulation libraries. Mobile and tablet touch drag-and-drop is intentionally excluded to preserve zero-dependency frontend delivery and workshop facilitator predictability.
- **Standard Interchange Formats (Markdown & Master JSON)**: Findings, triage classifications, and facilitator notes export to standard GitHub-Flavored Markdown and schema-validated JSON. Direct 3rd-party vendor API integrations (e.g. GitHub Issues, Jira Cloud REST API) are excluded by design to maintain zero network egress requirements and full air-gap compliance.

---

## 8. Accessibility & Colorblind Architecture (WCAG 2.2 AA)

- **WCAG 2.2 AA Contrast in Dark & Light Modes**: All interactive controls, badges, status messages, toast notifications, and Triage Wheel nodes maintain a minimum **4.5:1** contrast ratio across both Dark and Light themes (`data-theme="dark"` / `data-theme="light"` and `prefers-color-scheme`).
- **Universal Okabe-Ito Color Palette**: All standard and dynamically configured classification buckets and threat categories utilize the Okabe-Ito (2008) colorblind-safe palette, empirically distinguishable across deuteranopia, protanopia, and tritanopia color vision deficiencies.
- **Dual Visual Encoding (WCAG 1.4.1)**: Color is never used as the sole conveyor of information. Every category and bucket—standard, preset, or custom user-defined—is deterministically paired with one of 15 unique geometric shape indicators (`◆`, `▲`, `●`, `■`, `★`, `⬡`, `✦`, `✚`, `▼`, `◈`, `⬟`, `▶`, `❖`, `♠`, etc.) and 1-based numbering across cards, filters, triage columns, merge dashboards, and showcase views.
- **Full Keyboard & Screen Reader Accessibility**: Every modal enforces `ModalFocusTrap` focus trapping, centralized top-most `Escape` dismissal, localized `aria-label`/`title` attributes, visible `:focus-visible` outlines, and `prefers-reduced-motion` support.

---

## 9. Localization Architecture (1–N Languages)

- **Configurable Language Matrix**: Supported languages are configured via `SUPPORTED_LANGUAGES` (comma-separated ISO codes, default `en,fi`) and `DEFAULT_LANGUAGE` (default `en`). Both are exposed publicly via `GET /api/config` and drive dynamic UI language-switcher rendering.
- **Startup Fail-Fast Validation**: `validate_translation_assets(supported_languages)` verifies at boot that `SUPPORTED_LANGUAGES` is non-empty, `DEFAULT_LANGUAGE` is included in `SUPPORTED_LANGUAGES`, and every configured language has a valid `app/static/i18n/<lang>.json` file with non-empty translation strings (full key and `{placeholder}` parity against `en.json` is enforced by `scripts/validate_i18n.py`).
- **Strict Client-Side Translation**: Frontend modules resolve all UI strings through `i18n.t(key, params)` without silent hardcoded English fallbacks; any missing key renders `NO TRANSLATION(<key>)` to surface regressions immediately.
- **Deck Language Filtering & Diagnostics**: Custom and preset decks are filtered at load time to the active `SUPPORTED_LANGUAGES` using `DEFAULT_LANGUAGE` as the primary display language. Decks missing some configured languages produce a non-blocking warning in the wizard; decks containing zero supported languages are rejected with an error.
- **Latin (`la`) Reference Language**: Complete Latin UI (`app/static/i18n/la.json`), auxiliary data (`default_buckets.json`, `avatars.json`, `facilitator_prompts.json`, `sandbox_demo.json`, `presets_metadata.json`), and OWASP LLM Top 10 preset translations are included as a non-bilingual reference and test fixture (`SUPPORTED_LANGUAGES=en,fi,la` or `SUPPORTED_LANGUAGES=la DEFAULT_LANGUAGE=la`).

---

## 10. Author, Open Source Standards & AI Collaboration

- **Author**: **Tuukka Lahti**
- **AI Collaboration & Development**: Designed and engineered in partnership with **Google Gemini** and the **Google DeepMind Antigravity** agent platform.
- **License**: [MIT License](../LICENSE) &copy; 2026 Tuukka Lahti.
