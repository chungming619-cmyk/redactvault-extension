# Privacy Policy — RedactVault

**Effective Date:** December 19, 2026  
**Product:** RedactVault — Local PDF Redactor & OCR (Chrome Extension, Manifest V3)  
**Seller / Developer:** CM Tools (Chung Ming Chan)  
**Support & Privacy Email:** `chungming619@gmail.com`  
**Website:** `https://redactvault-one.vercel.app`  
**Privacy Policy URL:** `https://redactvault-one.vercel.app/privacy-policy.html`

---

## Summary

**Your documents never leave your device.** RedactVault is engineered as a 100% client-side, air-gapped Chrome Extension. All PDF parsing, page reordering/merging, automated PII scanning, local OCR, pixel-burn rasterization, metadata stripping, and post-export redaction verification execute entirely inside your browser's local memory.

---

## 1. Data We Do NOT Collect

RedactVault does **not** collect, transmit, store on external servers, sell, or share:

- PDFs, images, scanned documents, or exported files
- Extracted document text or OCR output
- Redaction coordinates, PII scan matches, or custom keywords/regexes
- Browsing history, open tabs, URLs, cookies, or page contents
- Usage analytics, crash telemetry, advertising identifiers, or IP logging by RedactVault

There are **no** analytics SDKs, remote scripts, external web fonts, or third-party CDNs inside the extension package.

## 2. Local Storage on Your Device

RedactVault uses Chrome's local-only extension storage (`chrome.storage.local`, **never** synced to the cloud) solely for:

- UI preferences (light/dark theme, default export DPI, metadata stripping toggle, optional burn color/label)
- User-created custom redaction profiles (Pro tier)
- Optional Polar.sh license key validation state (key, masked display key, activation ID, expiry, and last-validated timestamp for offline grace period)

Uninstalling the extension or clearing extension storage removes all locally stored data immediately.

## 3. Optional External Network Communication (Pro Licensing Only)

If you use the Free tier, RedactVault makes **zero** network requests.

If you choose to purchase and activate **RedactVault Pro** (`https://buy.polar.sh/polar_cl_lIBSr0e6HHHTtzcQ6pGY1AvFJ4RJ6MJOkhGN12Q1exH`), clicking **Activate**, **Re-validate**, or **Deactivate Key** sends a direct HTTPS POST request to Polar.sh's public Customer Portal License Key API:

- Endpoint: `https://api.polar.sh/v1/customer-portal/license-keys/validate` (and `/activate` or `/deactivate` if device activations are enabled)
- Payload sent: your license key, the RedactVault organization UUID, an optional generic label (`"RedactVault Chrome Extension"`), and (when applicable) an activation ID
- Data **never** sent: any document bytes, filenames, text, redactions, or browsing data

Polar.sh acts as the Merchant of Record for payment processing and license fulfillment. See Polar.sh's privacy policy at `https://polar.sh` for details on order/billing data handled during checkout.

## 4. Permissions Justification

RedactVault requests only two minimal Manifest V3 permissions:

- **`offscreen`**: Creates a short-lived local offscreen document (`offscreen.html`) solely to execute bundled local Tesseract.js WebAssembly OCR workers for scanned PDFs without network access.
- **`storage`**: Persists local UI preferences, saved redaction profiles, and optional Pro license validation state in `chrome.storage.local`.

RedactVault requests **no** `host_permissions`, **no** `<all_urls>`, **no** `tabs`, **no** `cookies`, **no** `webRequest`, and **no** content scripts.

## 5. Compliance & Accuracy Notice

Automated local PII scanning uses deterministic pattern matching (regex and checksum validation) and may miss sensitive information or flag benign values. RedactVault requires explicit human review before export and provides an automated post-export verification check, but **users remain solely responsible for visually verifying every exported document before disclosure**.

## 6. Contact

For privacy questions or data inquiries, contact:  
**CM Tools (Chung Ming Chan)**  
Email: `chungming619@gmail.com`
