# Chrome Web Store Listing — RedactVault

## Store Title (<= 45 chars)
`RedactVault — Local PDF Redactor & OCR` *(38 chars)*

## Short Description / Summary (<= 132 chars)
`100% local, zero-upload PDF redaction (pixel-burn), offline OCR, and PDF merge workbench. Your files never leave your browser.` *(126 chars)*

## Category
`Productivity` → `Tools`

## Single-Purpose Statement
RedactVault provides a single, self-contained local workbench tab for permanently redacting, running offline OCR on, reordering, and merging user-selected local PDF and image files entirely within the browser with zero file uploads.

---

## Full Store Description

**PRICING & FEATURE DISCLOSURE (UPFRONT BEFORE INSTALL):**
- **Free Tier ($0 — no account, no watermark):** Redact & export up to **3 pages per PDF**, single-file processing, manual pixel-burn redaction boxes, basic local PII scan (**email & phone regex**), 150–200 DPI export, metadata stripping, and built-in post-export verification.
- **RedactVault Pro ($19 one-time lifetime unlock — Early Bird Launch Price, no subscription):** **Unlimited pages**, **multi-PDF merge**, **full PII rule pack** (Luhn credit cards, US SSN, Mod-97 IBAN, National IDs, IPv4), **custom keywords & regex + saved profiles**, **100% offline local OCR**, and export **up to 300 DPI**. Checkout: https://buy.polar.sh/polar_cl_lIBSr0e6HHHTtzcQ6pGY1AvFJ4RJ6MJOkhGN12Q1exH

---

**RedactVault is a 100% client-side, air-gapped PDF redaction, offline OCR, and merge workbench built for legal, HR, compliance, finance, and privacy-sensitive workflows.**

Unlike cloud PDF editors that upload confidential documents to remote servers, RedactVault processes every byte locally inside Chrome memory. There are zero file uploads, zero external fonts, zero CDN scripts, and zero analytics trackers.

### True Destructive "Pixel-Burn" Redaction
Drawing a black rectangle over PDF text in a standard viewer does **not** actually remove the text — anyone can copy and paste it right out.
- Affected pages are **rasterized at 150–300 DPI** with redaction boxes permanently burned into the pixels before rebuilding a clean PDF via `pdf-lib`.
- **Zero selectable underlying text, annotations, or hidden form fields survive** on redacted pages.
- **Metadata scrubbing ON by default:** Strips Author, Title, Subject, Keywords, Creator, Producer, dates, and XMP streams.
- **Built-in "Verify Redaction" Self-Check:** Automatically re-parses the exported PDF bytes with `pdf.js` and confirms 0 characters remain extractable on redacted pages, 0 leaked strings remain anywhere, and computes a SHA-256 fingerprint.

### Local PII Auto-Scan + Mandatory Human Review
- Automatically scans both PDF text layers and OCR output locally for Emails, Phone Numbers, Credit Cards (Luhn checksum), US SSNs, IBANs (ISO 13616 Mod-97), National IDs (UK NIN, HKID, CA SIN, Passport/TIN), IPv4 addresses, and custom keywords/regex.
- Every match appears in an amber **Review Queue** requiring explicit human approval before export.
- *Disclaimer: Automated scanning uses deterministic patterns and may miss sensitive items or produce false positives. Always visually verify every page before sharing.*

### 100% Offline Local OCR (Scanned PDFs & Images)
- Bundles `tesseract.js` WebAssembly engine and English trained data (`eng.traineddata.gz`) **directly inside the extension package** — zero CDN fetches.
- Runs inside a Manifest V3 **Offscreen Document** sequentially with streaming canvas cleanup to keep memory usage low on 50+ page PDFs.
- Supports progress tracking, cancellation, `.txt` export, optional invisible searchable text overlay (on unredacted pages only), and one-click PII scanning of OCR text.

### Multi-Page Workbench & PDF Merge
- Drag-and-drop PDFs, PNG, JPG, or WebP images.
- Thumbnail rail with drag-and-drop reorder, 90° clockwise rotation (auto-rotates redaction boxes), and page deletion.
- Undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z`), solid pixel-burn vs translucent review preview, optional stamp labels (e.g., `REDACTED`), and clean Light/Dark UI.

---

### Free vs Pro One-Time Lifetime Unlock

**Free Tier ($0 — No account, no credit card, no watermark):**
- Up to **3 pages per PDF**
- Single-file processing
- Manual pixel-burn redaction boxes
- Basic local PII scan (**Email & Phone regex**)
- 150–200 DPI rasterization + automatic metadata stripping
- Post-export "Verify Redaction" self-check

**RedactVault Pro ($19 one-time lifetime unlock — Early Bird Launch Price, No subscription):**
- **Unlimited pages** per PDF
- **Multi-PDF merge** & batch queue
- **Full PII rule pack** (Luhn Credit Cards, US SSN, Mod-97 IBAN, National IDs, IPv4)
- **Custom keywords, custom regex & saved redaction profiles**
- **100% offline local Tesseract.js OCR** (offscreen WASM)
- **Archival export up to 300 DPI**

Licenses are fulfilled via **Polar.sh** (`https://buy.polar.sh/polar_cl_lIBSr0e6HHHTtzcQ6pGY1AvFJ4RJ6MJOkhGN12Q1exH`) and verified directly against Polar's public Customer Portal API (`api.polar.sh`) with a 30-day offline grace period.

---

### Publisher & Support Information
- **Seller / Publisher:** CM Tools (Chung Ming Chan)
- **Support / Privacy Email:** `chungming619@gmail.com`
- **Homepage URL:** `https://redactvault-one.vercel.app`
- **Pro Checkout URL:** `https://buy.polar.sh/polar_cl_lIBSr0e6HHHTtzcQ6pGY1AvFJ4RJ6MJOkhGN12Q1exH`
- **Privacy Policy URL:** `https://redactvault-one.vercel.app/privacy-policy.html`

---

## Permission Justifications (for Chrome Web Store Developer Dashboard)

- **`offscreen`**: Required to create a temporary Manifest V3 offscreen document (`offscreen.html`) that hosts local WebAssembly Web Workers for bundled `tesseract.js` OCR on scanned PDF pages without needing any remote server or CDN.
- **`storage`**: Required solely to store local UI preferences (light/dark theme, default DPI, metadata strip option, burn style), user-created redaction profiles (Pro), and optional Polar.sh Pro license validation status in `chrome.storage.local` (never synced, never sent to third parties).
- **Host Permissions**: **None requested.** No `<all_urls>`, no `tabs`, no `cookies`, no `webRequest`, and no content scripts.

## Privacy Practices Tab Checklist
- Single purpose: Local PDF redaction, OCR, and merge workbench.
- Remote code: **No** — all JavaScript, WebAssembly, and OCR model files are packaged locally inside the extension.
- Data collection: **None** (zero document bytes, browsing data, or telemetry collected; only optional user-initiated license key validation hits `api.polar.sh`).
- Certify limited use & zero sale/transfer of user data.

## Ready-to-Upload Store Visual Assets
- Small Promo Tile (`440×280`, RGB PNG no alpha): `dist/promo-440x280.png`
- Screenshots (`1280×800`, RGB PNG no alpha): `dist/store-screenshots/`
  1. `01-workbench-light.png`
  2. `02-pii-scan-human-review.png`
  3. `03-pixel-burn-verified.png`
  4. `04-local-ocr-dark-mode.png`
