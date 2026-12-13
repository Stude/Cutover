# Custom Decks Guide for Cutover

*Cutover* is designed to be fully extensible. In addition to five built-in presets — the general-purpose **Cutover Core** starter example deck (108 cards, non-regulatory baseline) and four standards-/regulation-aligned decks (**OWASP Top 10:2025** 60 cards, **OWASP LLM & Agentic AI** 54 cards, **DORA Resilience** 54 cards, and **NIS2 Infrastructure** 54 cards — see [Preset Sources & Traceability](PRESET_SOURCES.md)) — facilitators and security leads can easily author and load custom card decks tailored to specific organizations, industries, or compliance frameworks (e.g. **HIPAA**, **PCI-DSS**, **ISO 27001**).

Ready-to-use template files are available directly in the repository:
- JSON template: [examples/custom_deck_template.json](../examples/custom_deck_template.json)
- CSV template: [examples/custom_deck_template.csv](../examples/custom_deck_template.csv)

---

## 1. Supported File Formats

Cutover supports two standard file formats for custom decks:
1. **JSON (`.json`)**: Ideal for developer-authored decks, automated pipelines, and multi-language translations.
2. **CSV (`.csv`)**: Ideal for authoring in spreadsheet editors (Google Sheets, Microsoft Excel, LibreOffice Calc).

Both formats support **multi-language content** (keyed by ISO language codes such as `en`, `fi`, `la`) or **single-language content** (which displays in that language when it matches a configured `SUPPORTED_LANGUAGES` entry).

> [!NOTE]
> At runtime, Cutover filters deck card fields to the server's configured `SUPPORTED_LANGUAGES` (default `en,fi`). If a custom deck covers some but not all configured languages, the wizard displays a warning listing the missing languages; if it contains **none** of the configured languages, loading is rejected with an error. For testing and reference purposes, the built-in **OWASP LLM Top 10** preset also includes Latin (`la`) translations.

---

## 2. Field Specifications & Schema

Each card in a custom deck consists of the following attributes:

| Field Name (JSON) | CSV Column Aliases | Type | Required | Description |
|---|---|---|---|---|
| `id` | `id`, `ID` | `integer` or `string` | **Yes** | Unique identifier for the card across the deck (e.g. `1`, `2`, `"AI-01"`, `"DORA-04"`). |
| `category` | `category`, `Category` | `string` | **Yes** | Primary category name used for card suit grouping and team distribution. |
| `category_name` | `category_<lang>` (e.g. `category_en`, `category_fi`) | `object` or `string` | *Optional* | Localized category titles: `{"en": "...", "fi": "..."}`. Defaults to `category`. |
| `title` | `title` or `title_<lang>` (e.g. `title_en`, `title_fi`) | `object` or `string` | **Yes** | Card headline. Can be a plain string or a language map `{"en": "...", "fi": "..."}`. |
| `description` | `description` or `description_<lang>` (e.g. `description_en`, `description_fi`) | `object` or `string` | **Yes** | Detailed threat explanation describing the failure mode, impact, and consequences. |
| `image_url` | `image_url`, `Image_URL` | `string` | *Optional* | Path to card artwork. Defaults to `/card_assets/images/card_back.webp` if omitted. |

> [!NOTE]
> All CSV column names are **case-insensitive** (`ID`, `id`, `Category`, `category` are all accepted). If a single-language column like `title` is supplied instead of `title_<lang>`, it is treated as a string fallback under `DEFAULT_LANGUAGE`. Any language column suffix (`_<lang>`) is detected dynamically.

---

## 3. JSON Format Examples

A custom JSON deck is a top-level array containing card objects.

### A. Bilingual JSON Deck (Recommended)

```json
[
  {
    "id": 1,
    "category": "AI & Automation",
    "category_name": {
      "fi": "Tekoäly ja automaatio",
      "en": "AI & Automation"
    },
    "title": {
      "fi": "Rajoittamaton agenttitoiminta",
      "en": "Unbounded Agentic Execution"
    },
    "description": {
      "fi": "Autonomiset tekoälyagentit suorittavat tuhoavia kirjoitustoimintoja tai aiheuttavat kalliita virheketjuja pilvipalveluissa ilman pakollista ihmisvahvistusta.",
      "en": "Autonomous LLM agents perform destructive writes or trigger expensive error cascades across cloud integrations without human-in-the-loop gates."
    },
    "image_url": "/card_assets/images/card_back.webp"
  },
  {
    "id": 2,
    "category": "Identity & Access",
    "category_name": {
      "fi": "Identiteetti ja pääsynhallinta",
      "en": "Identity & Access"
    },
    "title": {
      "fi": "Vanhentumattomat API-avaimet",
      "en": "Non-Expiring Service API Keys"
    },
    "description": {
      "fi": "SaaS-palvelun palvelutunnuksille on luotu elinikäiset API-avaimet ilman automaattista kierrätystä tai käyttämättömyyden valvontaa.",
      "en": "Service credentials lack automated key rotation, allowing leaked long-lived API keys to remain valid and undetected indefinitely."
    }
  }
]
```

### B. Single-Language (Monolingual) JSON Deck

If authoring only in one language (e.g. English), you can supply simple strings:

```json
[
  {
    "id": "SEC-01",
    "category": "Cloud Security",
    "title": "Publicly Readable S3 / GCS Buckets",
    "description": "Cloud storage access permissions were left publicly readable after temporary migration testing."
  },
  {
    "id": "SEC-02",
    "category": "Cloud Security",
    "title": "Missing Audit Logging During Cutover",
    "description": "Bulk migration API calls and administrative actions are not forwarded to the centralized SIEM."
  }
]
```

---

## 4. CSV Format Examples

### A. Bilingual CSV Deck (Standard)

```csv
id,category,title_en,title_fi,description_en,description_fi,image_url
1,AI & Automation,Unbounded Agentic Execution,Rajoittamaton agenttitoiminta,"Autonomous LLM agents perform destructive writes without human approval.","Autonomiset tekoälyagentit suorittavat tuhoavia kirjoituksia ilman ihmisen vahvistusta.",/card_assets/images/card_back.webp
2,Identity & Access,Non-Expiring API Keys,Vanhentumattomat API-avaimet,"Service credentials lack automated rotation policies.","Palvelutunnuksilta puuttuu automaattinen kierrätyskäytäntö.",
```

### B. Single-Language CSV Deck

```csv
id,category,title,description
1,Data Protection,Missing Transport Encryption,"Sensitive patient records are transmitted over unencrypted HTTP across an integration endpoint."
2,Data Protection,Unmonitored Bulk Export,"Users can download the entire customer directory in CSV format without alerting."
```

### Authoring Rules & Tips for Spreadsheets:
1. **UTF-8 Encoding**: When exporting from Microsoft Excel or Apple Numbers, choose **CSV UTF-8 (Comma delimited)**. This ensures that Scandinavian characters (`ä`, `ö`, `å`) and special punctuation render correctly.
2. **Text Quoting**: Any title or description containing commas, quotes, or semicolons must be wrapped in double quotes: `"This text, which has a comma, is quoted"`.
3. **Column Order**: The column order does not matter; the parser matches columns by header name.

---

## 5. Using Custom Decks in the Workshop

### Loading via Game Creation Wizard
1. Open the Cutover Game Wizard (`/#create`).
2. In the **1. Workshop & Deck** card section of the single-page wizard, configure the workshop name, facilitator password, optional facilitator name, and select **"Upload Custom Deck"**.
3. Drag and drop or browse your `.json` or `.csv` file.
4. The wizard automatically:
   - Validates that the file contains cards.
   - Extracts all unique categories from the deck.
   - Automatically populates the category distribution for all player groups.
   - Updates the card count to match your custom deck size.
5. Optionally expand *Customize Triage & Categories (Optional)* to adjust buckets or per-group categories, configure groups/players and privacy settings in the **2. Teams & Privacy** card section on the same page, and click **Deal Cards & Create Game**.

### In-Game Custom Cards (Dynamic Threat Creation)
In addition to pre-loaded decks, Cutover supports on-the-fly custom card creation during the live workshop. Any player or facilitator can click **"+ New Threat Card"** in the triage interface to capture newly discovered threats or domain-specific concerns directly into the active matrix.

Manually added threats use the shared [card-back artwork](../card_assets/images/card_back.webp) in the player view, card details, and Showcase.

---

## 6. Validating Your Custom Deck CLI

Cutover includes an automated deck validation CLI tool. Run it before your workshop to ensure your file is error-free:

```bash
python3 scripts/validate_deck.py examples/custom_deck_template.json
# or
python3 scripts/validate_deck.py examples/custom_deck_template.csv
```

### What the Validator Checks:
- **Structural Integrity**: Valid JSON syntax or well-formed CSV escaping.
- **ID Uniqueness**: Verifies there are zero duplicate card IDs.
- **Mandatory Fields**: Ensures `id`, `category`, `title`, and `description` are present and non-empty.
- **Description Quality Warning**: Warns if any description is unusually short (< 15 characters).
- **Category & Card Balance Recommendations**:
  - Recommends at least **20–54 cards** for multi-player group workshops.
  - Recommends at least **4–6 categories** for balanced suit dealing across teams.
