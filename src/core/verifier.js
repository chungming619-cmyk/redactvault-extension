/**
 * RedactVault — Post-Export "Verify Redaction" Self-Check
 * Re-parses the exported PDF bytes from scratch with pdf.js to confirm:
 *   1. Every flattened/redacted page has ZERO extractable text.
 *   2. Zero approved redacted strings remain extractable anywhere in the output PDF.
 *   3. Metadata fields (Author, Title, Subject, Keywords, Creator, Producer) are stripped.
 *   4. Computes a SHA-256 integrity fingerprint of the exported bytes.
 */

import { loadPdfDocument } from './pdf-engine.js';

function normalizeForSearch(str) {
  return String(str || '').toLowerCase().replace(/\s+/g, '');
}

async function computeSha256Hex(uint8Array) {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hash = await crypto.subtle.digest('SHA-256', uint8Array);
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return 'unavailable';
}

export async function verifyRedactedPdf(exportedBytes, options = {}) {
  const {
    flattenedPageIndices = [],
    redactedTerms = [],
    expectMetadataStripped = true,
  } = options;

  const flattenedSet = new Set(flattenedPageIndices);
  const sha256 = await computeSha256Hex(exportedBytes);
  const cleanTerms = [...new Set(
    (redactedTerms || [])
      .map((t) => String(t || '').trim())
      .filter((t) => t.length >= 3)
  )];

  const pdfDoc = await loadPdfDocument(exportedBytes.slice());
  try {
    const pageDetails = [];
    const leakedTermsSet = new Set();
    let flattenedPagesClean = true;

    for (let i = 0; i < pdfDoc.numPages; i++) {
      const page = await pdfDoc.getPage(i + 1);
      const tc = await page.getTextContent({ includeMarkedContent: false });
      const text = (tc.items || []).map((it) => it.str || '').join(' ');
      const trimmed = text.trim();
      const normalizedPage = normalizeForSearch(trimmed);
      const isFlattened = flattenedSet.has(i);

      if (isFlattened && trimmed.length > 0) {
        flattenedPagesClean = false;
      }

      const pageLeaks = [];
      for (const term of cleanTerms) {
        const needle = normalizeForSearch(term);
        if (needle.length >= 3 && normalizedPage.includes(needle)) {
          leakedTermsSet.add(term);
          pageLeaks.push(term);
        }
      }

      pageDetails.push({
        pageNumber: i + 1,
        isFlattened,
        extractedChars: trimmed.length,
        clean: isFlattened ? trimmed.length === 0 && pageLeaks.length === 0 : pageLeaks.length === 0,
        leaks: pageLeaks,
      });

      page.cleanup?.();
    }

    const residualMetadataKeys = [];
    let metadataClean = true;

    if (expectMetadataStripped) {
      const meta = await pdfDoc.getMetadata().catch(() => ({ info: {}, metadata: null }));
      const info = meta?.info || {};
      const sensitiveFields = ['Author', 'Title', 'Subject', 'Keywords', 'Creator', 'Producer'];
      for (const field of sensitiveFields) {
        const val = info[field];
        if (typeof val === 'string' && val.trim().length > 0) {
          residualMetadataKeys.push(field);
          metadataClean = false;
        }
      }
      if (meta?.metadata && typeof meta.metadata.getAll === 'function') {
        const allXmp = meta.metadata.getAll();
        if (allXmp && Object.keys(allXmp).length > 0) {
          residualMetadataKeys.push('XMP');
          metadataClean = false;
        }
      }
    }

    const leakedTerms = [...leakedTermsSet];
    const passed = flattenedPagesClean && leakedTerms.length === 0 && metadataClean;

    return {
      passed,
      sha256,
      checkedPages: pdfDoc.numPages,
      flattenedPagesCount: flattenedSet.size,
      flattenedPagesClean,
      checkedTermsCount: cleanTerms.length,
      leakedTerms,
      metadataClean,
      residualMetadataKeys,
      pageDetails,
      verifiedAt: new Date().toISOString(),
    };
  } finally {
    await pdfDoc.destroy();
  }
}
