# RedactVault — Local PDF Redaction, OCR & Merge Workbench (MV3)

**RedactVault** is a production-grade, 100% client-side, air-gapped Chrome Extension (Manifest V3) for permanently redacting PDFs and images, running offline Tesseract.js OCR inside an MV3 Offscreen Document, and merging/reordering pages — with **zero file uploads** and **minimal permissions (`["offscreen", "storage"]`)**.

## Install & Live Links

- **Chrome Web Store:** https://chromewebstore.google.com/detail/cekdopnibmidpiocgflbfnfnhgjfpnjc
- **Website:** https://redactvault-one.vercel.app
- **Privacy Policy:** https://redactvault-one.vercel.app/privacy-policy.html

## Key Features

- **Dedicated Full-Tab Workbench (`workbench.html`)**: Drag-and-drop PDFs, PNG, JPG, or WebP files; multi-page thumbnail rail with drag-and-drop reorder, 90° clockwise rotation (auto-rotates redaction boxes), and page delete; zoomable viewer; Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`); Light/Dark legal-tech UI.
- **True Destructive "Pixel-Burn" Redaction**:
  - Draw manual boxes and/or run local deterministic PII auto-scan (Email, Phone, Luhn Credit Cards, US SSN, Mod-97 IBAN, National IDs/HKID/UK NIN/CA SIN/Passport, IPv4, plus custom keywords/regex and saved profiles).
  - **Mandatory Human Review**: Every detected PII candidate stays in an amber `pending` queue until explicitly approved or dismissed.
  - On export, affected pages are **rasterized at 150 / 200 / 300 DPI** with redaction rectangles permanently burned into the pixels before rebuilding a brand-new PDF via `pdf-lib`. Zero selectable text, annotations, or hidden form fields survive on redacted pages.
  - **Metadata Scrubbing (Default ON)**: Strips `Author`, `Title`, `Subject`, `Keywords`, `Creator`, `Producer`, dates, and XMP catalog `Metadata` streams.
  - **Post-Export "Verify Redaction" Self-Check**: Automatically re-parses the output PDF bytes with `pdf.js` to confirm `0` extractable characters on every flattened page, `0` leaked redacted strings anywhere, clean metadata, and a SHA-256 fingerprint.
- **100% Local Offline OCR (MV3 Offscreen Document)**:
  - Bundles `tesseract.js` (`worker.min.js`, `tesseract-core-simd-lstm.wasm.js`, `tesseract-core-lstm.wasm.js`, and `@tesseract.js-data/eng` `eng.traineddata.gz`) locally inside the extension package — **zero CDN fetches**.
  - Runs inside `offscreen.html` with `workerBlobURL: false` and explicit local `chrome-extension://` paths.
  - Sequential page-by-page processing with immediate canvas disposal to prevent tab OOM on 50+ page PDFs, progress bar, cancel button, `.txt` export, optional invisible OCR overlay on *unredacted* pages only, and one-click PII scanning of OCR output.
- **Freemium Gating + Zero-Backend Polar.sh Licensing**:
  - **Free**: up to 3 pages/PDF, single-file processing, manual boxes, Email & Phone PII scan, 150–200 DPI, metadata strip, Verify check.
  - **Pro ($19 one-time lifetime unlock — Early Bird)**: unlimited pages, multi-PDF merge, full PII pack + custom regex/keywords + saved profiles, local OCR, up to 300 DPI.
  - Uses Polar.sh's public Customer Portal License Key API (`POST https://api.polar.sh/v1/customer-portal/license-keys/validate` & `/activate` & `/deactivate`) with **zero secret tokens** inside the extension and a 30-day offline grace period.

---

## Project Structure

```
redactvault-extension/
├── manifest.json                   # Strict MV3 manifest (["offscreen", "storage"], exact CSP)
├── package.json
├── PRIVACY.md                      # Local-first privacy policy
├── privacy-policy.html             # Standalone zero-CDN HTML privacy policy (Vercel/GH Pages)
├── CWS_LISTING.md                  # Chrome Web Store listing, pricing disclosure, permission justifications
├── src/
│   ├── background.js               # MV3 service worker (opens/focuses workbench, manages offscreen doc)
│   ├── workbench.html              # Full-tab workbench UI
│   ├── workbench.css               # Minimal light/dark legal-tech stylesheet (system fonts only)
│   ├── workbench.js                # Main controller
│   ├── offscreen.html              # Offscreen document host
│   ├── offscreen.js                # Local Tesseract.js WASM OCR runner
│   ├── core/
│   │   ├── licensing.js            # Polar.sh Customer Portal API client & Free/Pro gating
│   │   ├── pii-scanner.js          # Local PII engine + OCR line unification
│   │   ├── pdf-engine.js           # PDF.js loader, image import, pixel-burn export, metadata strip
│   │   ├── verifier.js             # Post-export pdf.js verification + SHA-256
│   │   └── profiles.js             # chrome.storage.local settings & custom profile persistence
│   └── icons/                      # 16x16, 48x48, 128x128 PNGs + SVG source
├── scripts/
│   ├── generate_icons.mjs          # Pure-Node supersampled PNG icon generator
│   ├── build.mjs                   # esbuild bundler + vendor MV3 sanitizer + zip packager
│   └── audit_mv3.mjs               # Strict MV3 / air-gap / CSP / URL / icon auditor
└── test/
    ├── generate_fixtures.mjs       # Synthetic-only PDF test fixtures generator
    ├── verify_core.mjs             # Unit tests for PII rules, rotation, Polar licensing
    ├── e2e_extension.mjs           # Real Chrome MV3 E2E tests (Playwright + local Chrome)
    └── fixtures/                   # Synthetic test PDFs (zero real personal data)
```

---

## Development, Build, Audit & Test

```bash
npm install

# Generate icons (already committed under src/icons/)
npm run icons

# Production build -> dist/extension/ and dist/redactvault-mv3.zip
npm run build

# Run strict MV3 & CWS compliance audit (scans ALL files including vendor/)
npm run audit

# Generate synthetic test fixtures (already committed under test/fixtures/)
npm run fixtures

# Run unit tests (PII rules, Luhn, Mod-97 IBAN, SSN, rotation, Polar API contract)
npm run test:unit

# Run real Chrome MV3 E2E tests (requires google-chrome / chromium)
npm run test:e2e

# Generate Chrome Web Store promo tile (440x280 RGB) & screenshots (1280x800 RGB)
npm run assets

# Full pipeline (build + audit + unit + e2e)
npm test
```

## Loading Unpacked in Chrome

1. Run `npm run build`.
2. Open `chrome://extensions/` and enable **Developer mode**.
3. Click **Load unpacked** and select `dist/extension/`.
4. Click the **RedactVault** toolbar icon to open the workbench tab.

---

## Polar.sh Production Configuration

Live Polar.sh public configuration is wired into [src/core/licensing.js](src/core/licensing.js) and [src/workbench.html](src/workbench.html):

- `POLAR_CONFIG.POLAR_ORG_ID`: `b017a420-5c26-4010-83b0-9489470b47a8`
- `POLAR_CONFIG.CHECKOUT_URL`: `https://buy.polar.sh/polar_cl_lIBSr0e6HHHTtzcQ6pGY1AvFJ4RJ6MJOkhGN12Q1exH`
- Publisher: `CM Tools (Chung Ming Chan)` · Support: `chungming619@gmail.com`

No Polar access tokens or secret keys are stored inside the extension — Polar's `/v1/customer-portal/license-keys/*` endpoints are designed specifically for public client apps.

---

## Standalone Static Site (`site/` for Vercel)

Auto-deployed from `site/` on Vercel (Framework Preset: **Other**, Root Directory: `site`):

- Homepage: `https://redactvault-one.vercel.app` (`site/index.html` — Free vs Pro comparison, Polar.sh checkout CTA, zero external CDNs/fonts)
- Privacy Policy: `https://redactvault-one.vercel.app/privacy-policy.html` (`site/privacy-policy.html` — standalone Privacy Policy page for Chrome Web Store)

---

## Local Dev/Test Pro Toggle (DEV Builds ONLY)

Production builds (`npm run build`) compile with `__REDACTVAULT_DEV_BUILD__ = false`, which **completely removes** all dev bypass code via dead-code elimination (enforced automatically by `scripts/audit_mv3.mjs`).

For local development/QA testing without a live Polar license key:

1. Build with the dev flag:
   ```bash
   npm run build:dev
   ```
2. Load `dist/extension/` in Chrome, open DevTools Console on the workbench tab, and run:
   ```js
   await chrome.storage.local.set({ redactvault_dev_pro: true });
   location.reload();
   ```
3. To revert to Free tier in a dev build:
   ```js
   await chrome.storage.local.remove('redactvault_dev_pro');
   location.reload();
   ```

> Never upload a `build:dev` package to the Chrome Web Store. Always build release packages with `npm run build && npm run audit`.

---

## Pre-Upload Chrome Web Store Checklist

1. Confirm live site and privacy policy respond at `https://redactvault-one.vercel.app` and `https://redactvault-one.vercel.app/privacy-policy.html`.
2. Copy listing text and permission justifications from `CWS_LISTING.md` (already populated with `$19 one-time lifetime unlock`, `CM Tools (Chung Ming Chan)`, `chungming619@gmail.com`, live Vercel URLs, and Polar.sh checkout URL).
3. Upload `dist/promo-440x280.png` and the 4 `1280×800` RGB PNG screenshots from `dist/store-screenshots/`.
4. Run `npm test` to confirm clean build, audit pass, unit tests, and E2E pass.
5. Upload `dist/redactvault-mv3.zip` to the Chrome Web Store Developer Dashboard.