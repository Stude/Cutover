# Privacy Policy & Data Protection

**Last updated:** 2026-12-13  
**Version:** 1.0.0  
**Applicable Law:** EU General Data Protection Regulation (GDPR, EU 2016/679), ePrivacy Directive (2002/58/EC, Art. 5(3)), and the Finnish Data Protection Act (1050/2018).

---

### 1. Introduction & Roles (Data Controller vs. Open-Source Reference)
*Cutover: The SaaS Migration Threat Game* is an open-source (MIT License) threat modeling tool and card game.
- **Open Source Authors:** Tuukka Lahti and contributors provide the software free and open-source on an "as-is" basis. The authors do not operate as data controllers for self-hosted, on-premises, or private cloud installations.
- **Self-Hoster / Workshop Organizer:** The entity or individual deploying and running the application (e.g., in Google Cloud Run, Docker container, or on a local LAN) acts as the **Data Controller** under EU GDPR for any workshops they conduct.

### 2. Cookies & Browser Local Storage (ePrivacy Directive Art. 5(3))
Cutover adheres to the strictest privacy-by-design standards:
- **Zero HTTP Cookies:** The application sets and reads zero HTTP cookies (`Set-Cookie`). It uses no third-party analytics, marketing trackers, telemetry, or external CDNs.
- **Technically Necessary Web Storage:** The application utilizes only strictly necessary HTML5 Web Storage items:
  - `cutover_theme`: User preference (`auto`, `dark`, or `light`).
  - `cutover_lang`: User language selection (among configured `SUPPORTED_LANGUAGES`).
  - `cutover_view_density`: UI layout density (`compact` or `cards`).
  - `cutover_showcase_prompts`: Facilitator Showcase discussion-prompt panel visibility preference.
  - `cutover_facilitator_name`: Optional facilitator name for report metadata (24-hour TTL).
  - `cutover_avatar_*`: Player selected mythological deity avatar (24-hour TTL).
  - `cutover_state_*`: Player card placements and responses (24-hour TTL expiration).
  - `cutover_modified_*`, `cutover_exported_*` & `cutover_last_export_time`: Timestamps ensuring work is not lost before export (24-hour TTL).
  - `cutover_fac_*`, `cutover_fac_local_state_*`, `cutover_fac_modified_*`, `cutover_fac_exported_*`: Facilitator notes and workshop state (24-hour TTL).
  - `cutover_offline_fac_*`, `cutover_merge_*`: Offline merge state and generated reports (24-hour TTL).
  - `master_token_*`, `player_token_*`, `cutover_e2ee_key_*`, `cutover_fac_name_*`, `cutover_exported`, `last_active_*`, `last_active_facilitator_game_id`, `last_active_game_id`, `last_active_player_hash` (`sessionStorage`): Ephemeral session credentials destroyed automatically when the browser tab is closed.

### 3. Data Processing & Purpose (GDPR Art. 5 & Art. 6)
Cutover is engineered around **data minimization**:
- **No User Accounts:** No names, emails, phone numbers, or passwords are collected. Player identities are workshop-specific pseudonyms or functional roles (e.g., *"Cloud Architect"*).
- **Zero-Knowledge by Default:** By default (`DEFAULT_SERVER_SYNC=false`), no player responses or notes are transmitted to the server. Data remains solely within participants' local browser memory.
- **End-to-End Encrypted (E2EE) Cloud Sync vs. Server-Side Envelope Boundary:** When cloud synchronization is enabled, cryptographic responsibilities are strictly separated:
  - **Player Triage Sync (Zero-Knowledge E2EE):** Browsers use client-side 256-bit **AES-256-GCM End-to-End Encryption (E2EE)** via the W3C Web Crypto API. The 256-bit symmetric key is carried strictly within the URL hash fragment (`#player:...:<e2eeKey>`), which browsers never transmit in HTTP requests. Both client and server reject plaintext downgrade attempts (the server returns HTTP 400 if `e2ee: true` is missing; the browser locks sync if the E2EE key is absent). Stored player triage packages remain Zero-Knowledge ciphertexts unreadable by the server or cloud operator.
  - **Game Creation & Facilitator `master_state` (Server-Side AEAD Envelope Encryption):** Session metadata, dealt decks, and facilitator `master_state` are encrypted at rest on the server using **AES-256-GCM AEAD** (600,000-round PBKDF2-HMAC-SHA256 / HKDF-SHA256). These server-processed artifacts use server-side envelope encryption rather than client-side E2EE.
- **Logging & IP Rate Limiting:** Player tokens are transmitted strictly via the `X-Player-Token` request header rather than URL paths (preventing GFE access log exposure), with defense-in-depth redaction (`/player/[REDACTED]`) in application logs. In production (`LOG_FORMAT=json`), client IPs are logged as a salted SHA-256 hash (`client_ip_hash`), whereas local development (`LOG_FORMAT=text`) uses standard development logs. Abuse is prevented via an in-memory, LRU-capped ($O(1)$, max 2,000 IPs) Token Bucket rate limiter without persistent IP storage.
- **Infrastructure Logs (Cloud Run GFE):** When deployed on Google Cloud Run, Google Frontend (GFE) edge proxies may retain standard HTTP network access logs (client IP, HTTP status, request bytes) under Google Cloud service terms (typically 30-day default retention in Cloud Logging) managed by the cloud project administrator.

### 4. Data Retention & Destruction (GDPR Art. 5(1)(e))
- **Browser Storage:** Workshop data, notes, and facilitator name expire automatically 24 hours after creation (non-personal UI preferences such as theme, language, view density, and prompt visibility persist), or all browser storage can be purged on demand via *"Purge All Browser Local Storage"*.
- **Server Storage:** Game sessions and encrypted records are permanently destroyed within **7 days** of creation (`created_at + 7 days`). In Google Cloud Storage, lifecycle rules (`age = 7`, `soft_delete_policy = 0`) prevent orphaned data or retained snapshots.
- **Immediate Erasure (Right to Erasure):** The facilitator can permanently erase the game session from the server at any time (`POST /api/games/{id}/delete`).

### 5. Data Subject Rights (GDPR Art. 15–20)
- **Right of Access & Portability (Art. 15 & 20):** Users can export their triage decisions, notes, and threat registers at any point in standard JSON and Markdown formats.
- **Right to Erasure (Art. 17):** Users can clear all device storage with one click. Facilitators can trigger immediate server deletion.

### 6. International Data Transfers (GDPR Chapter V)
Recommended deployment region is within the EU/EEA (e.g., Google Cloud `europe-north1` in Hamina, Finland). In default Zero-Knowledge or LAN mode, no data ever leaves the participants' devices.
