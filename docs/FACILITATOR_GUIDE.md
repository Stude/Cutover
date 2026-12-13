# Cutover Workshop Facilitator's Guide

This playbook outlines how to facilitate a structured SaaS Threat Modeling Workshop using **Cutover**.

> [!TIP]
> **Realistic Time Budgeting & Deck Sizing**: Group discussion is where the real value happens—and it takes time. As a practical rule of thumb, reviewing **~40 cards with 4 participants takes roughly 3 hours**. Use the wizard's deck-size setting (and *Must-Triage Cards* pinning) to match your time slot:
> - **Focused session (60–90 min):** Deal **16–24 cards** total and focus Stage 3 discussion on `Requires Code Changes` and `Requires Vendor/Contract Review`.
> - **Half-day deep-dive (3–4 hours):** Deal **36–54 cards** (or a full compliance preset).
> - **Full 108-card Core deck:** Split across **2–3 sessions** rather than attempting all 108 cards in one sitting.

---

## Workshop Overview (Focused 16–24 Card Session Example)

| Stage | Typical Duration | Primary Objective | Tooling / Features |
|---|---|---|---|
| **1. Setup & Onboarding** | 10 min | Assign roles, share private player links, explain triage categories. | Facilitator Dashboard, LAN/Wi-Fi mode |
| **2. Silent Individual Triage** | 15–20 min | Each player sorts their private dealt cards into triage buckets. | Player Workspace, Radial Triage Wheel, `Move to...` menu & keyboard shortcuts, Timer |
| **3. Group Review & Mitigations** | 30–60+ min *(longer for 36+ cards)* | Review high-priority threats together and agree on mitigations. | Showcase Mode (`Showcase`), Handled toggle |
| **4. Backlog Export & Next Steps** | 5–10 min | Export actions into GitHub/GitLab, Confluence, and threat registers. | Consolidated Markdown Report, Master JSON |

---

## Stage 1: Setup & Role Assignment (10 mins)

> [!NOTE]
> **Browser Compatibility**: Chrome-, WebKit-, and Firefox-based desktop browsers are supported, with manual testing conducted primarily on Chrome-based browsers. Mobile/tablet touch drag-and-drop is not supported.

1. **Accessing the Workshop Environment:**
   - **Option A: Google Cloud Deployment (Recommended for remote & hybrid teams):**
     - Deploy using [Google Cloud Deployment Guide](CLOUD_DEPLOYMENT.md) and open your deployed Cloud Run URL: `https://<service-name>-<hash>.a.run.app` (or custom domain `https://threats.mycompany.com`).
     - Global, secure HTTPS access. Players connect with 1 click without VPNs, accounts, or software installation.
   - **Option B: Local Machine / Same-Room Wi-Fi:**
     - Start the server: `./scripts/run_local.sh` (or `./scripts/run_local.sh --https` for auto-generated local self-signed HTTPS) and open `http://localhost:8080` (or `https://localhost:8080`).
     - Share the automatically generated local Wi-Fi / LAN link (e.g. `http://192.168.1.50:8080`) with players on the same network.
   - **Option C: Offline / Air-Gapped Workstations:**
     - Players can run Cutover locally or use exported JSON files; the facilitator merges them client-side in the browser via **Merge Results** inside the open facilitator dashboard.

2. **Configure the Game in the Wizard:**
   - **Game Name:** e.g., *"Q4 Enterprise CRM SaaS Migration Threat Model"*.
   - **Master Password:** Set a secure facilitator password to access the dashboard.
   - **Deck Presets & Compliance Packages** (see [Preset Sources & Traceability](PRESET_SOURCES.md)):
     - `Cutover Core (108 cards, 10 categories)`: General-purpose starter example deck for SaaS migration, architecture, and cloud workshops (not tied to a specific regulation or standard; intended as an adaptable baseline).
     - `OWASP Top 10:2025 (60 cards, 10 categories)`: Web & API application security covering A01–A10:2025 (access control & SSRF, misconfiguration, supply chain, crypto, injection, insecure design, authentication, integrity, logging/alerting, and exceptional conditions).
     - `OWASP LLM & Agentic AI (54 cards, 6 categories)`: Aligned with OWASP LLM 2026 & Agentic Applications (ASI01–ASI10), covering prompt/context attacks, RAG privacy, MCP/model supply chain, autonomous tool execution, DoW/misinformation, and EU AI Act governance.
     - `DORA Resilience (54 cards, 6 categories)`: Full 5-pillar European financial sector ICT operational resilience (RTS/ITS, 4h/72h/1m reporting, TLPT/TIBER-EU, Register of Information, subcontracting chains, and threat intelligence sharing).
     - `NIS2 Infrastructure (54 cards, 6 categories)`: Essential and important entity resilience aligned with Directive (EU) 2022/2555 & Implementing Regulation (EU) 2024/2690 (governance, asset/SDLC lifecycle, supply chain, OT/IT defense, 24h/72h/1m reporting, and physical/crisis continuity).
     - `Custom Deck`: Upload a tailored `.json` or `.csv` deck. See the [Custom Decks Guide](CUSTOM_DECKS.md) and ready-to-use templates in [examples/](../examples/custom_deck_template.json).
   - **Must-Triage Cards:**
     - Facilitator can assign specific mandatory card IDs to groups to guarantee critical architecture threats are triaged even when using a smaller random hand size.
   - **Triage Buckets:** Default 5 columns cover most teams (fully customizable under *Customize Triage & Categories (Optional)*):
     - *Requires Testing*
     - *Requires Code Changes*
     - *Requires Investigation*
     - *Requires Vendor / Contract Review*
     - *Not Applicable / Resolved*
   - **Groups & Categories:**
     - Split technical participants (Developers, DevOps) and governance participants (Product Owners, Legal, InfoSec).
     - Each group receives relevant threat categories.
     - Each player is assigned a unique mythological animal deity avatar (e.g. Fenrir, Anubis, Garuda, Qilin, Kitsune, Phoenix, Sobek) for easy visual identity in both light and dark themes.
   - **Data Privacy & Storage Mode (Cloud Sync):**
     - **Zero-Knowledge Privacy Mode (Default):** Player card placements, triage buckets, and vulnerability notes are stored exclusively in each participant's local browser memory and are **never** transmitted to or stored on an external server.
     - **Cloud Sync Mode (Optional Opt-In):** If running on an internal trusted enterprise server and real-time dashboard progress metrics are desired, check *"Store player responses on server (cloud sync)"*.
3. **Distribute Links:**
   - Click **Copy invitations (Teams/Slack)** to copy a beautifully formatted invite message directly into Slack or Microsoft Teams.
   - If hosting locally on office Wi-Fi, select **LAN (<ip>)** under *Link host:* to generate links accessible to everyone on the network.
   - Send each participant their unique personal link. All player and game URLs contain 128-bit unguessable cryptographic tokens resistant to brute-forcing.

![Facilitator Dashboard showing KPIs, player progress, and Master Threat Status Register](screenshots/facilitator-dashboard-dark.png)

---

## Stage 2: Silent Individual Triage (15–20 mins)

> [!NOTE]
> **Card Ownership & Triage Exclusivity**: Only the participant who was dealt a card can classify or move it into a triage column (or return it to hand). Other participants and the facilitator can inspect any card, toggle `Handled`, add or edit sticky notes (`P1–P3` / `@owner`), and create custom threat cards, but cannot reclassify another player's dealt card.

1. **Start the Workshop Timer:**
   - Click `15m` on the top navbar timer and hit `▶`.
   - **Automatic LAN Clock Sync:** The countdown automatically synchronizes in real time to all connected players across the local Wi-Fi / LAN, complete with live sync indicators and unison expiration alerts.
2. **Player Instructions:**
   - Ask players to inspect their dealt cards.
   - Dragging any card immediately opens the fullscreen **Radial Triage Wheel** overlay (`Triage Wheel`, also toggled via `W`): dropping onto an outer bucket node classifies the card, dropping onto the center hub keeps/returns the card to hand, and pressing `Esc` cancels without moving the card. Players can also classify cards using the **`Move to...`** dropdown, the **Card Details** modal pills, or keys `1`–`9` (`0` = back to hand). Direct column-to-column drag-and-drop behind the wheel overlay is not used.
   - Prioritize higher-risk threats toward the top of each column using the `▲ / ▼` nudge arrow buttons on each card (cards cannot be drag-reordered within a column).
   - Encourage players to use keyboard shortcuts: `← / → / ↑ / ↓` to navigate, `Enter / Z` to enlarge, `W` to open/close the radial Triage Wheel, `Space / H` to mark handled, and `Esc` to cancel/close.
3. **Monitor Progress:**
   - **In Cloud Sync Mode:** Watch the **Individual Player Links** section update in real time as cards are classified.
   - **In Privacy Mode (Default):** Player progress remains strictly local on their devices. At the end of the silent triage, ask each player to click **Export Results** → **Raw JSON** to download their assessment package.

![Cutover Radial Triage Wheel showing the active threat card alongside orbital triage buckets in Dark Mode](screenshots/triage-wheel-dark.png)

---

## Stage 3: Group Review & Mitigation Consensus (30–60+ mins)

1. **Consolidate Results (If Privacy Mode was used):**
   - Click **Merge Results** in the top navigation or facilitator menu.
   - Drop the participants' exported `.json` files into the consolidation box. Cutover merges classifications, highlights consensus vs. conflicts, and combines sticky notes client-side without an external server.
   - When finished, click **← Back to Game** to return directly to your active workshop session.
2. **Launch Showcase Mode (`Showcase`):**
   - Share your screen on Teams / Google Meet or project to the meeting room wall.
   - Showcase Mode displays cards cleanly in full screen without exposing passwords or private links.
   - Sticky notes preserve unsaved drafts across triage updates and support post-submit editing of priority (`▲ P1`, `◆ P2`, `● P3`) and assignee (`@owner`) directly in the card modal or Showcase view.

![Showcase Presentation Mode in Light Theme with player placements, sticky notes, and prompts](screenshots/showcase-light.png)
3. **Reviewing by Category:**
   - Focus on columns that represent immediate engineering or commercial action:
     - **Requires Code Changes:** Who owns the implementation? What ticket is needed?
     - **Requires Vendor / Contract Review:** Does the DPA or SLA protect against this threat?
     - **Requires Investigation:** Who will verify configuration with the SaaS provider?
4. **Marking Handled:**
   - As actionable mitigations or owners are agreed upon, toggle the card to `✓ Handled` (press `Space` or click button).

---

## Stage 4: Backlog Export & Action Items (5–10 mins)

1. **Export Executive Summary & Master Register:**
   - From the Facilitator Dashboard, click **Export** → **Markdown (.md)** (or **Export Markdown** in the Merge view) to save a complete markdown summary for Confluence, Notion, or internal security audits.
   - Click **Export** → **JSON (.json)** (or **Export Master JSON** in the Merge view) to archive the full structured threat matrix, classifications, and player notes.
2. **Wrap-up:**
   - Thank participants. The entire threat modeling exercise is documented, prioritized, and linked directly to your backlog!
