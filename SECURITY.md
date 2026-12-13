# Security Policy & Maintenance Disclaimer

## Maintenance & Security Response

> [!IMPORTANT]
> **Best-Effort Maintenance**: Cutover is an independent open-source project provided under the MIT License without a formal commercial SLA. Security reports and pull requests are warmly welcome and reviewed on a best-effort basis.
>
> You are freely encouraged to audit, fork, adapt, and build upon this codebase for your own security workshops under the terms of the MIT License.

---

## Security Architecture Overview

**Cutover: The SaaS Migration Threat Game** is engineered with security and privacy by design.

> [!TIP]
> A detailed STRIDE threat modeling analysis, trust boundaries, and residual risk assessment is documented in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

1. **Envelope Encryption at Rest (AES-256-GCM)**:
   - All workshop game states, custom deck definitions (`deck_cards`), and triage records stored in Google Cloud Storage or local disk are encrypted at rest using authenticated AES-256-GCM.
   - Master game records are encrypted with a 256-bit key derived via **PBKDF2-HMAC-SHA256** (600,000 iterations, 16-byte cryptographically secure random salt).
   - Individual player packages and facilitator live states use separate random high-entropy tokens and unique nonces for every payload.
2. **Zero-Knowledge Privacy Mode (Default)**:
   - Player triage card placements, bucket assignments, and confidential vulnerability notes are stored exclusively in participants' local browsers (`DEFAULT_SERVER_SYNC=false`).
   - Responses are **never sent to or stored on an external server** by default, eliminating the risk of leaking sensitive enterprise risk findings to untrusted hosts.
   - When cloud sync is disabled, the server actively rejects triage persistence requests with **HTTP 403 Forbidden**.
   - Server operators can enforce this globally with `ALLOW_SERVER_SYNC=false`.
3. **128-Bit Cryptographic Link & Token Entropy (Brute-Force Infeasible)**:
   - Both `game_id` and `player_token` contain 128 bits of cryptographic randomness (`secrets.token_urlsafe(16)` and `secrets.token_hex(16)`), creating $2^{128} \approx 3.4 \times 10^{38}$ possibilities.
   - At 1,000,000 brute-force requests per second, searching the space would require over $10^{25}$ years.
   - Active token-bucket IP rate limiting (`RATE_LIMIT_AUTH_PER_MIN=20`) throttles unlock attempts and failed token/password probes with HTTP 429, while valid authenticated workshop requests use a separate 240 req/min/IP session limiter so teams behind shared corporate NAT operate smoothly.
   - Player access tokens are hashed with SHA-256 before storage indexing, preventing token recovery from storage snapshots.
4. **No External CDNs or Third-Party Trackers**:
   - All styles, scripts, fonts, and illustrations are self-contained within the application.
   - Zero telemetry, tracking cookies, or external analytics are loaded.
5. **Denial-of-Wallet, Cross-Origin Isolation & Resource Protection**:
   - Hard payload size limit (`MAX_PAYLOAD_BYTES=262144` / 256 KB).
   - IP-based rate limiting on game creation, authentication, and workshop session endpoints.
   - In-memory 3-second write-through TTL cache and 3-second negative 404 cache in `GoogleCloudStorage` prevent repeated Class B GCS GET operations from polling or 404 scanning loops.
   - Cross-Origin Isolation and browser feature lockdown via `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, `Cross-Origin-Resource-Policy: same-origin`, and `Permissions-Policy: geolocation=(), microphone=(), camera=(), payment=(), usb=(), browsing-topics=(), autoplay=(), display-capture=()`.
   - Automatic 7-day TTL expiration policy for all stored game files.
   - Cloud Run configuration hard ceiling (`max-instances = 1`) and scale-to-zero (`min-instances = 0`) to prevent billing surprises.
6. **Local Self-Signed TLS & Sanitized Access Logging**:
   - Local offline workshop runs can invoke `./scripts/run_local.sh --https`, generating an automated X.509 self-signed certificate with Subject Alternative Names (SAN) binding `127.0.0.1` and the active LAN IP (private key written and enforced at `0600`).
   - Server request logging systematically redacts secret player URL tokens (`/player/[REDACTED]`) to prevent token leaks into server terminal output or container log aggregators.
7. **Cryptographic Entropy & Clean Exception Hygiene**:
   - All runtime card dealing and avatar assignment utilize operating-system cryptographic randomness (`secrets.SystemRandom()`), completely eliminating non-cryptographic PRNGs from live execution paths.
   - Deterministic test seeds (`seed is not None`) remain isolated and annotated (`# nosec B311`).
   - Backend modules avoid broad silent exception handling (`except ...: pass`), using typed guards and structured `logger.debug()` diagnostics instead.
8. **Privacy-by-Design, Zero Cookies & GDPR Compliance (Right to Erasure)**:
   - Zero HTTP cookies (`Set-Cookie`) used throughout the application; technical local storage only (ePrivacy Art. 5(3)).
   - Fully documented in [docs/PRIVACY.md](docs/PRIVACY.md).
   - Automated 7-day TTL destruction on GCS and local storage (`Config.GAME_TTL_DAYS = 7`).
   - GDPR Art. 17 Right to Erasure implemented via `POST /api/games/{id}/delete`, allowing facilitators to permanently purge games and all encrypted responses immediately.
   - Search engine crawler isolation enforced via `/robots.txt` (`Disallow: /`), HTTP response header `X-Robots-Tag: noindex, nofollow, noarchive`, and `<meta name="robots" content="noindex, nofollow, noarchive">`.

---

## Architectural Security Trade-Offs

Key architectural security, privacy, and cost-efficiency trade-offs are documented in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#35-architectural-decisions-and-trade-offs).

---

## Reporting a Vulnerability

If you discover a security vulnerability in this reference implementation, please report it responsibly:

1. **Do not open a public GitHub issue.**
2. Use [GitHub Private Vulnerability Reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately) on this repository.
3. Please include:
   - A description of the vulnerability.
   - Step-by-step reproduction instructions or a minimal proof of concept.
   - Potential impact on workshop participants or infrastructure.

As noted in the disclaimer above, this repository is provided as-is without a formal SLA or guaranteed response window, but privately reported security issues are reviewed on a best-effort basis prior to any public disclosure.
