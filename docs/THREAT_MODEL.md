# Threat Model for Cutover: The SaaS Migration Threat Game

This document outlines the architectural threat model of Cutover itself, adhering to the **STRIDE** methodology (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege) and OWASP Application Security Verification Standard (ASVS) 5.0 principles.

---

## 1. System Scope & Architecture Overview

Cutover is an open-source workshop platform for collaborative threat modeling. It can run in three execution modes:
1. **Local Air-Gapped / Offline**: Single-machine or offline browser execution with zero server communication.
2. **Local Area Network (LAN)**: Standard Python HTTP server with ephemeral self-signed TLS and Zero-Knowledge triage defaults.
3. **Google Cloud Run (Cost-Optimized)**: Serverless container with TLS termination by Google Cloud and optional AES-256-GCM encrypted persistence in Google Cloud Storage.

### Trust Boundaries
- **TB-1 (Client Browser)**: Untrusted client runtime executing Vanilla ES2022 UI, Web Crypto E2EE, and 24-hour HTML5 Web Storage.
- **TB-2 (Application Server / Cloud Run)**: Python HTTP/TLS runtime enforcing CSRF origin checks, rate limiting, AEAD envelope encryption, and per-player token isolation.
- **TB-3 (Persistence Layer)**: Local disk (`data/games/`, `0600`) or Google Cloud Storage (`gs://<bucket>/games/`, 7-day TTL) holding only encrypted envelopes.
- **TB-4 (Per-Player Isolation)**: Multi-group workshops where each participant receives a unique 128-bit `X-Player-Token` and HKDF-SHA256 E2EE subkey, preventing cross-player tampering or decryption.

```mermaid
flowchart TD
    subgraph Client ["Client Browser (TB-1)"]
        UI["Vanilla ES2022 UI / DOM"]
        Storage["HTML5 Web Storage (TTL 24h)"]
    end

    subgraph Server ["Python Runtime / Cloud Run (TB-2)"]
        HTTP["HTTP Server (http.server / ssl)"]
        RateLimit["In-Memory Rate Limiter (Token Bucket)"]
        Crypto["Crypto Engine (AES-256-GCM / PBKDF2)"]
    end

    subgraph StorageLayer ["Persistence Layer (TB-3)"]
        LocalDisk["Local Storage: data/games/*.json (0600, 7d TTL)"]
        GCS["Google Cloud Storage: gs://bucket/games/ (7d TTL)"]
    end

    Client -- "TLS 1.2+ / JSON + X-Player-Token (URL fragment stays client-side)" --> Server
    Server -- "Encrypted Envelopes (AES-GCM + AAD)" --> StorageLayer
```

---

## 2. STRIDE Threat Analysis & Mitigations

| Category | Threat Scenario | Impact | Mitigation Control & Verification |
| :--- | :--- | :--- | :--- |
| **Spoofing** | Adversary attempts to guess or forge a player access token to submit fake ratings. | Low to Medium | 128-bit cryptographic tokens generated via `secrets.token_hex(16)`. Stored in server state hashed with SHA-256 (`hash_token()`), verified via SHA-256 hash-indexed lookup and OpenSSL constant-time AES-256-GCM tag verification. |
| **Spoofing** | Facilitator master dashboard access brute-forced. | Medium | Facilitator master password protected by PBKDF2-HMAC-SHA256 (600,000 rounds per OWASP guidelines) + per-IP (`RATE_LIMIT_AUTH_PER_MIN = 20`) and per-game authentication rate limiters + `_PBKDF2_SEMAPHORE` (`HTTP 429 crypto_busy`). |
| **Tampering** | Man-in-the-Middle (MitM) packet inspection or session tampering over LAN. | High | Automated self-signed TLS certificate generation (`ensure_local_tls_cert`) using modern ECDSA (SECP256R1 / NIST P-256) keys with SAN IP/DNS matching; strict TLS context forcing TLS 1.2+ and forward secret ciphers. |
| **Tampering** | Cross-Site Request Forgery (CSRF) submitting state changes via malicious third-party website. | High | Strict `Origin` header validation against `Host` and explicit whitelist (`CORS_ALLOWED_ORIGINS`). Content-Type enforcement (`application/json`). |
| **Repudiation** | Dispute over workshop conclusions or triage inputs. | Low | Every card placement records the author pseudonym, timestamp, and optional rationale. Full export available as immutable structured JSON or Markdown snapshot. |
| **Information Disclosure** | Facilitator or player tokens leaked in server logs, reverse proxies, or access reports. | High | Player tokens are transmitted strictly via client-side URL fragments (`/#player:{id}:{token}`) and `X-Player-Token` request headers so GFE proxies never log tokens; defense-in-depth redaction remains in `log_request_message()` (`(/player/)(?!triage(?:\b\|/\|$)\|avatar(?:\b\|/\|$))[^/\s?]+` -> `[REDACTED]`). |
| **Information Disclosure** | Cloud storage, server memory, or host compromise exposes workshop triage decisions and vulnerability notes. | High | **Strict E2EE Boundary & Per-Player HKDF Isolation:** Player triage sync (`POST /api/games/{id}/player/triage`) strictly enforces client-side 256-bit AES-GCM E2EE with mandatory `aad_bound: true` (`game_id:player_id` AAD) and 12-byte IV validation (`app/static/js/crypto.js`). Each participant receives a unique HKDF-SHA256 subkey (`HKDF-SHA256(rootKey, salt=gameId, info="player:" + playerId)`) in `#player:...:<subkey>`, while the facilitator keeps the single `rootKey` and derives per-player subkeys on the fly. Plaintext downgrade attempts are rejected with HTTP 400 on write and explicitly rejected with warnings on client/facilitator read paths (`allow_server_sync=true`). |
| **Information Disclosure** | Cloud storage bucket compromised or leaked. | High | All player data and facilitator notes encrypted at rest with **AES-256-GCM AEAD** using per-player / per-session keys derived via HKDF-SHA256. GCS public access prevention `enforced`. Zero-knowledge by default (`DEFAULT_SERVER_SYNC=false`). |
| **Supply-Chain & Build Tampering** | Compromised upstream action, container base image, or dependency injects malicious code into runtime or static UI. | High | GitHub Actions are pinned to full 40-character commit SHAs; container runs as non-root `nologin` user with `chmod 700` data directories; Dependabot applies a 5-day cooldown and Trivy scans container images in CI; strict CSP (`script-src-attr 'none'`, zero `unsafe-inline`) blocks injected inline scripts/styles. |
| **Denial of Service** | Volumetric HTTP flooding, massive payloads, or CPU exhaustion via PBKDF2 hammering. | High | Hard payload size limit (`MAX_PAYLOAD_BYTES = 256 KB`), negative Content-Length rejection, `_PBKDF2_SEMAPHORE` concurrency cap (`429 crypto_busy`), token-bucket IP rate limiter, and Cloud Run `max_instance_count = 1` cost/scale ceiling. Client-side file upload limits (256 KB custom decks, 2 MB offline merge JSON, max 50 merge files, max 500 deck cards). |
| **Elevation of Privilege** | Player escapes group sandbox to access facilitator control plane or executes prototype pollution. | High | Cryptographically separated authorization: Facilitator requires 256-bit `X-Master-Token` or master password; player token grants access strictly to the assigned player subset via `X-Player-Token` header. Client-side prototype pollution defense (`safeJsonParse`, `Object.create(null)` maps). |

---

## 3. Sensitive Data Classification

1. **Facilitator Master Password**: Never stored in plaintext on disk or in the cloud. Used solely to derive a transient key-encryption key (KEK) via PBKDF2-HMAC-SHA256 (600,000 rounds, 16-byte random salt) for AES-256-GCM key wrapping.
2. **Player Tokens**: Unguessable 128-bit tokens. Hashed via SHA-256 before storage.
3. **Card Triage & Notes (Cryptographic Boundary)**: Player triage synchronization is strictly protected by client-side zero-knowledge E2EE (AES-256-GCM with per-player HKDF-SHA256 subkeys, mandatory `aad_bound: true`, and 12-byte IV verification; server rejects non-E2EE or unbound payloads with HTTP 400, and client/facilitator read paths reject unencrypted server payloads when `allow_server_sync=true`). Game creation metadata and facilitator `master_state` use server-side AES-256-GCM AEAD envelope encryption with `game_id` bound into Additional Authenticated Data (AAD) to prevent ciphertext transplant attacks.

### Compromised Server Visibility (Metadata vs. E2EE Ciphertext)

When `allow_server_sync=true`, the table below specifies what a compromised server (with access to active request memory or decrypted server envelopes) can and cannot observe:

| Data Element | Server Visibility | Protection Mechanism & Rationale |
| :--- | :--- | :--- |
| **`triage_state`** (placements, orders, handled flags, card notes, triage custom cards) | **Hidden (Ciphertext Only)** | Client-side AES-256-GCM E2EE using per-player HKDF-SHA256 subkey and mandatory `game_id:player_id` AAD (`aad_bound: true`). Server never sees the root key or player subkeys. |
| **`triaged_count`, `handled_count`, `notes_count`** | **Visible (Metadata)** | Bounded integer progress counters (`0..1000`) sent alongside E2EE ciphertext to render dashboard progress indicators before/without key recovery. |
| **`player_name`, `group_name`, `avatar`, `player_id`** | **Visible in Active Requests (Encrypted at Rest)** | Required for routing, player links, and dashboard labels; protected at rest by server-side AES-256-GCM envelope encryption. |
| **`timer_state`** (`duration_seconds`, `remaining_seconds`, `is_running`) | **Visible (Metadata)** | Plaintext workshop synchronization state stored in the game bundle so all participants see a synchronized countdown. |
| **`master_state`** (facilitator handled flags, facilitator notes, facilitator custom cards, `facilitator_name`) | **Visible in Authenticated Memory (Server-Encrypted at Rest, Not E2EE)** | Protected at rest via server-side AES-256-GCM (`master_token` / PBKDF2), but visible in server memory during `GET /api/games/{id}` and `POST /api/games/{id}/master-state`. |

---

## 4. Residual Risks & Operational Assumptions

- **Host Security**: The application assumes the underlying host OS (or Cloud Run environment) has not been root-compromised.
- **Client Malware**: Keyloggers or malicious browser extensions on a participant's device are outside the application trust boundary.
- **Facilitator Password Selection**: If the facilitator chooses a trivial password, rate limiting slows brute-force attacks, but offline attacks against a stolen database bundle would be feasible. The UI includes a built-in cryptographically strong password generator.

### Accepted Residual Risks

| Risk / Scenario | Impact | Likelihood | Mitigating Control & Acceptance Rationale |
| :--- | :--- | :--- | :--- |
| **Endpoint Malware** | High | Low | Client-side keyloggers or compromised browser extensions fall outside the web application trust boundary (TB-1). Accepted per industry standard practice. |
| **Weak Master Password** | Medium | Low | A weak facilitator password exposes the stored bundle to offline dictionary attacks if exfiltrated. Mitigated by the built-in password generator and PBKDF2-HMAC-SHA256 (600,000 iterations). |
| **Single-Instance In-Memory Locking** | Low | Low | Single-instance (`max_instances=1`) in-memory locks protect against concurrent writes. Extreme load returns HTTP 429, protecting the server and Cloud Run billing. |
| **GCS Key Compromise** | Critical | Very Low | If a GCP project IAM admin key leaks, an attacker could delete the bucket. Mitigated by least-privilege IAM (custom `cutover_storage_rw` role scoped with a `games/` object prefix condition) and Cloud Logging monitoring. |
