/**
 * RedactVault — PDF Engine (pdf.js + pdf-lib)
 *
 * Implements:
 *   - Safe PDF.js loading (always clones bytes with .slice() to prevent ArrayBuffer detachment)
 *   - Normalized visual text-line extraction for accurate PII hit boxes
 *   - Local image-to-page import (PNG/JPG/WebP)
 *   - True Destructive Pixel-Burn raster export via canvas -> lossless PNG -> pdf-lib
 *   - Full PDF metadata stripping (Info dictionary + XMP catalog Metadata stream)
 *   - Immediate canvas memory disposal after each page
 */

import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import { PDFDocument, PDFName, StandardFonts, degrees, rgb } from 'pdf-lib';

let workerConfigured = false;

export function ensurePdfJsWorker() {
  if (workerConfigured) return;
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdfjs/pdf.worker.mjs');
  }
  workerConfigured = true;
}

function getStandardFontDataUrl() {
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
    return chrome.runtime.getURL('vendor/pdfjs/standard_fonts/');
  }
  return undefined;
}

export async function loadPdfDocument(uint8Array) {
  ensurePdfJsWorker();
  const safeCopy = uint8Array instanceof Uint8Array ? uint8Array.slice() : new Uint8Array(uint8Array).slice();
  const opts = {
    data: safeCopy,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: false,
  };
  const fontUrl = getStandardFontDataUrl();
  if (fontUrl) {
    opts.standardFontDataUrl = fontUrl;
  }
  const loadingTask = pdfjsLib.getDocument(opts);
  return loadingTask.promise;
}

/**
 * Extract visual lines sorted top-to-bottom, left-to-right in normalized [0, 1] viewport coords.
 */
export async function extractPageLines(pdfPage, extraRotation = 0) {
  const effectiveRotation = ((pdfPage.rotate || 0) + (extraRotation || 0)) % 360;
  const viewport = pdfPage.getViewport({ scale: 1, rotation: effectiveRotation });
  const textContent = await pdfPage.getTextContent({ includeMarkedContent: false });

  const items = [];
  for (const raw of textContent.items || []) {
    if (!raw || typeof raw.str !== 'string') continue;
    const str = raw.str;
    if (!str.length) continue;

    // Transform PDF text matrix into viewport pixel coordinates (origin top-left)
    const tx = pdfjsLib.Util.transform(viewport.transform, raw.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(raw.height || 10);
    const x = tx[4];
    const baselineY = tx[5];
    const width = Math.max(1, (raw.width || 0) * Math.abs(viewport.scale || 1));

    const normX = Math.max(0, Math.min(1, x / viewport.width));
    const normTop = Math.max(0, Math.min(1, (baselineY - fontHeight * 0.88) / viewport.height));
    const normW = Math.max(0.001, Math.min(1 - normX, width / viewport.width));
    const normH = Math.max(0.006, Math.min(1 - normTop, (fontHeight * 1.15) / viewport.height));

    items.push({
      str,
      x: normX,
      y: normTop,
      w: normW,
      h: normH,
      right: normX + normW,
      midY: normTop + normH * 0.5,
      hasEOL: Boolean(raw.hasEOL),
    });
  }

  // Group into visual lines
  items.sort((a, b) => (Math.abs(a.midY - b.midY) < 0.008 ? a.x - b.x : a.midY - b.midY));

  const lines = [];
  for (const item of items) {
    if (!item.str.trim() && !item.hasEOL) continue;
    const tol = Math.max(0.008, item.h * 0.55);
    const group = lines.find((g) => Math.abs(g.midY - item.midY) <= tol);
    if (group) {
      group.items.push(item);
      group.midY = group.items.reduce((acc, it) => acc + it.midY, 0) / group.items.length;
    } else {
      lines.push({ midY: item.midY, items: [item] });
    }
  }

  return lines
    .map((group) => {
      group.items.sort((a, b) => a.x - b.x);
      let text = '';
      const spans = [];
      let prevRight = null;
      let avgCharW = 0.008;

      for (const it of group.items) {
        const piece = it.str;
        if (!piece.length) continue;

        if (prevRight !== null) {
          const gap = it.x - prevRight;
          if (gap > Math.max(0.003, avgCharW * 0.45) && !text.endsWith(' ') && !piece.startsWith(' ')) {
            text += ' ';
          }
        }

        const start = text.length;
        text += piece;
        spans.push({
          start,
          end: text.length,
          bbox: { x: it.x, y: it.y, w: it.w, h: it.h },
        });
        prevRight = it.right;
        if (piece.trim().length > 0) {
          avgCharW = Math.min(0.02, Math.max(0.003, it.w / piece.length));
        }
      }
      return { text, spans };
    })
    .filter((line) => line.text.trim().length > 0);
}

/**
 * Find any underlying text strings that intersect user-drawn manual redaction boxes.
 * Used by the post-export verifier to confirm manual boxes also purged their text.
 */
export function extractTextIntersectingBoxes(lines, boxes) {
  const terms = new Set();
  if (!Array.isArray(lines) || !Array.isArray(boxes) || boxes.length === 0) {
    return [];
  }

  for (const box of boxes) {
    const bx0 = box.x;
    const by0 = box.y;
    const bx1 = box.x + box.w;
    const by1 = box.y + box.h;

    for (const line of lines) {
      for (const span of line.spans || []) {
        const sb = span.bbox;
        const sx0 = sb.x;
        const sy0 = sb.y;
        const sx1 = sb.x + sb.w;
        const sy1 = sb.y + sb.h;
        const overlapX = Math.max(0, Math.min(bx1, sx1) - Math.max(bx0, sx0));
        const overlapY = Math.max(0, Math.min(by1, sy1) - Math.max(by0, sy0));
        if (overlapX > 0 && overlapY > 0) {
          const slice = line.text.slice(span.start, span.end).trim();
          // Only record non-trivial substrings that are genuinely inside the covered span
          if (slice.length >= 4 && overlapX / Math.max(0.001, sb.w) >= 0.4 && overlapY / Math.max(0.001, sb.h) >= 0.4) {
            terms.add(slice);
          }
        }
      }
    }
  }

  return [...terms];
}

export async function renderPageToCanvas(pdfPage, canvas, { scale = 1, extraRotation = 0 } = {}) {
  const effectiveRotation = ((pdfPage.rotate || 0) + (extraRotation || 0)) % 360;
  const viewport = pdfPage.getViewport({ scale, rotation: effectiveRotation });
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));

  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await pdfPage.render({
    canvasContext: ctx,
    viewport,
  }).promise;

  return { widthPx: canvas.width, heightPx: canvas.height, viewport };
}

/**
 * Decode a local image file (PNG/JPG/WebP) into normalized PNG bytes + PDF point dimensions.
 */
export async function importImageAsPageData(file) {
  const blobUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Unable to decode image: ${file.name}`));
      el.src = blobUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;

    const canvas = document.createElement('canvas');
    canvas.width = natW;
    canvas.height = natH;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, natW, natH);
    ctx.drawImage(img, 0, 0, natW, natH);

    const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());

    // Dispose canvas immediately
    canvas.width = 0;
    canvas.height = 0;

    // Fit sensibly to US Letter width scale (612 pt max width) preserving aspect ratio
    const maxPtW = 612;
    const scalePt = natW > 0 ? Math.min(1, maxPtW / natW) : 1;
    const ptW = natW > 612 ? maxPtW : Math.max(72, natW * 0.75);
    const ptH = natW > 0 ? (ptW * natH) / natW : 792;

    return {
      pngBytes,
      pixelWidth: natW,
      pixelHeight: natH,
      widthPt: ptW,
      heightPt: ptH,
      aspectScale: scalePt,
    };
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export async function renderImageBytesToCanvas(pngBytes, canvas, { targetWidthPx, extraRotation = 0 } = {}) {
  const blob = new Blob([pngBytes], { type: 'image/png' });
  const blobUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode stored image bytes'));
      el.src = blobUrl;
    });

    const rot = ((extraRotation % 360) + 360) % 360;
    const rotated90 = rot === 90 || rot === 270;
    const baseW = rotated90 ? img.height : img.width;
    const baseH = rotated90 ? img.width : img.height;
    const scale = targetWidthPx ? targetWidthPx / baseW : 1;

    canvas.width = Math.max(1, Math.round(baseW * scale));
    canvas.height = Math.max(1, Math.round(baseH * scale));

    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rot * Math.PI) / 180);
    const drawW = rotated90 ? canvas.height : canvas.width;
    const drawH = rotated90 ? canvas.width : canvas.height;
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    return { widthPx: canvas.width, heightPx: canvas.height };
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

function drawRedactionBoxesOnCanvas(ctx, widthPx, heightPx, boxes) {
  for (const box of boxes) {
    const bx = Math.floor(box.x * widthPx);
    const by = Math.floor(box.y * heightPx);
    const bw = Math.ceil(box.w * widthPx);
    const bh = Math.ceil(box.h * heightPx);

    ctx.save();
    ctx.fillStyle = box.fillColor || '#000000';
    ctx.fillRect(bx, by, bw, bh);

    if (box.label && bh >= 14 && bw >= 36) {
      const fontSize = Math.max(8, Math.min(Math.floor(bh * 0.56), 28));
      ctx.font = `bold ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = (box.fillColor || '#000000').toLowerCase() === '#ffffff' ? '#000000' : '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.beginPath();
      ctx.rect(bx + 2, by + 1, Math.max(0, bw - 4), Math.max(0, bh - 2));
      ctx.clip();
      ctx.fillText(box.label, bx + bw / 2, by + bh / 2);
    }
    ctx.restore();
  }
}

/**
 * Strip Info dictionary metadata AND catalog XMP Metadata stream.
 */
export function stripPdfMetadata(pdfDoc) {
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setCreator('');
  pdfDoc.setProducer('');
  // Overwrite dates to Unix epoch so creation/mod times are scrubbed
  const epoch = new Date(0);
  pdfDoc.setCreationDate(epoch);
  pdfDoc.setModificationDate(epoch);
  try {
    pdfDoc.catalog.delete(PDFName.of('Metadata'));
  } catch {
    // ignore if absent
  }
}

/**
 * True Destructive Pixel-Burn Export.
 *
 * Affected pages (those with >=1 approved redaction box, imported images, or all pages when flattenAll=true)
 * are rasterized at the configured DPI, redaction rectangles are permanently painted into the pixel buffer,
 * and a brand-new image-only page is assembled in pdf-lib — zero selectable text, annotations, or form fields survive.
 *
 * Unredacted PDF pages are copied natively via pdf-lib (preserving crisp vectors) and can optionally receive
 * an invisible searchable OCR text layer (never applied to redacted pages).
 */
export async function exportRedactedPdf(pages, filesMap, options = {}) {
  const {
    dpi = 200,
    stripMetadata = true,
    flattenAll = false,
    embedOcrOverlay = false,
    onProgress = null,
  } = options;

  const outDoc = await PDFDocument.create();
  const srcLibDocs = new Map();
  const flattenedPageIndices = [];
  let ocrFont = null;

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (typeof onProgress === 'function') {
      onProgress({ current: i + 1, total: pages.length, label: `Processing page ${i + 1} of ${pages.length}…` });
    }

    const approvedBoxes = page.approvedBoxes || [];
    const shouldFlatten = flattenAll || approvedBoxes.length > 0 || page.sourceType === 'image';

    if (shouldFlatten) {
      flattenedPageIndices.push(i);
      const canvas = document.createElement('canvas');
      let pageWidthPt = page.widthPt || 612;
      let pageHeightPt = page.heightPt || 792;

      if (page.sourceType === 'pdf') {
        const fileEntry = filesMap.get(page.fileId);
        const pdfPage = await fileEntry.pdfDoc.getPage(page.sourcePageIndex + 1);
        const effectiveRotation = ((pdfPage.rotate || 0) + (page.rotation || 0)) % 360;
        const ptViewport = pdfPage.getViewport({ scale: 1, rotation: effectiveRotation });
        pageWidthPt = ptViewport.width;
        pageHeightPt = ptViewport.height;

        const scale = dpi / 72;
        const { widthPx, heightPx } = await renderPageToCanvas(pdfPage, canvas, {
          scale,
          extraRotation: page.rotation || 0,
        });
        const ctx = canvas.getContext('2d', { alpha: false });
        drawRedactionBoxesOnCanvas(ctx, widthPx, heightPx, approvedBoxes);
      } else {
        const rot = ((page.rotation || 0) % 360 + 360) % 360;
        const swapped = rot === 90 || rot === 270;
        pageWidthPt = swapped ? page.heightPt : page.widthPt;
        pageHeightPt = swapped ? page.widthPt : page.heightPt;

        const targetW = Math.max(100, Math.round((pageWidthPt / 72) * dpi));
        const { widthPx, heightPx } = await renderImageBytesToCanvas(page.imageBytes, canvas, {
          targetWidthPx: targetW,
          extraRotation: page.rotation || 0,
        });
        const ctx = canvas.getContext('2d', { alpha: false });
        drawRedactionBoxesOnCanvas(ctx, widthPx, heightPx, approvedBoxes);
      }

      const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());

      // Immediately release backing store to prevent OOM on large PDFs
      canvas.width = 0;
      canvas.height = 0;

      const embedded = await outDoc.embedPng(pngBytes);
      const outPage = outDoc.addPage([pageWidthPt, pageHeightPt]);
      outPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: pageWidthPt,
        height: pageHeightPt,
      });
    } else {
      // Unredacted PDF page copied via pdf-lib
      const fileEntry = filesMap.get(page.fileId);
      let srcLib = srcLibDocs.get(page.fileId);
      if (!srcLib) {
        srcLib = await PDFDocument.load(fileEntry.rawBytes.slice(), { ignoreEncryption: true });
        srcLibDocs.set(page.fileId, srcLib);
      }

      const [copied] = await outDoc.copyPages(srcLib, [page.sourcePageIndex]);
      const baseRot = copied.getRotation().angle || 0;
      if (page.rotation) {
        copied.setRotation(degrees((baseRot + page.rotation) % 360));
      }

      // Optional invisible OCR searchable layer ONLY on unredacted pages
      if (embedOcrOverlay && Array.isArray(page.ocrWords) && page.ocrWords.length > 0 && page.ocrImgWidth && page.ocrImgHeight) {
        if (!ocrFont) {
          ocrFont = await outDoc.embedFont(StandardFonts.Helvetica);
        }
        const { width: pw, height: ph } = copied.getSize();
        for (const w of page.ocrWords) {
          const txt = String(w.text || '').trim();
          if (!txt || !w.bbox) continue;
          const x = (w.bbox.x0 / page.ocrImgWidth) * pw;
          const wordH = Math.max(4, ((w.bbox.y1 - w.bbox.y0) / page.ocrImgHeight) * ph);
          const y = ph - (w.bbox.y1 / page.ocrImgHeight) * ph;
          // Restrict to WinAnsi printable ASCII/Latin-1 range supported by StandardFonts.Helvetica
          const safeTxt = txt.replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
          if (!safeTxt) continue;
          copied.drawText(safeTxt, {
            x,
            y,
            size: Math.max(4, Math.min(wordH * 0.9, 48)),
            font: ocrFont,
            color: rgb(0, 0, 0),
            opacity: 0,
          });
        }
      }

      outDoc.addPage(copied);
    }
  }

  if (stripMetadata) {
    stripPdfMetadata(outDoc);
  }

  const bytes = await outDoc.save({ useObjectStreams: false });
  return {
    bytes,
    flattenedPageIndices,
    totalPages: pages.length,
    metadataStripped: stripMetadata,
  };
}

/**
 * Generates a synthetic 2-page NDA / Employment contract PDF in memory for instant 5-second onboarding.
 * Contains strictly fake PII (email, phone, fake HKID) and sample /Info metadata.
 */
export async function buildSampleContractPdfBytes() {
  const doc = await PDFDocument.create();
  doc.setTitle('Sample Employment & NDA Contract (Synthetic)');
  doc.setAuthor('Jordan Lee (Synthetic Sample)');
  doc.setSubject('5-Second Pixel-Burn Redaction Test');
  doc.setCreator('RedactVault Local Sample Generator');

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await doc.embedFont(StandardFonts.Helvetica);

  // Page 1
  const p1 = doc.addPage([612, 792]);
  p1.drawText('CONFIDENTIAL EMPLOYMENT & NDA CONTRACT', {
    x: 56,
    y: 726,
    size: 16,
    font: fontBold,
    color: rgb(0.08, 0.14, 0.24),
  });
  p1.drawText('Synthetic 2-Page Sample Document — Zero Real Personal Data', {
    x: 56,
    y: 704,
    size: 10,
    font: fontReg,
    color: rgb(0.38, 0.44, 0.52),
  });

  const p1Lines = [
    '1. Parties & Onboarding Verification',
    'Contractor Name: Jordan Lee',
    'Primary Email: jordan.lee@acme-legal.example',
    'Direct Phone: +1 (415) 555-0194',
    'HKID Reference: A123456(3)',
    '',
    '2. Confidentiality Obligations',
    'The Contractor agrees not to disclose proprietary records, compensation terms,',
    'or personal identifiers to any external third party or cloud document service.',
    '',
    '3. Try RedactVault Pixel-Burn in 5 Seconds:',
    '  Step A: Click "Scan PII" in the right panel (or draw boxes on any line above).',
    '  Step B: Approve the highlighted candidates.',
    '  Step C: Click "Burn & Export PDF" to permanently flatten text into pixels.',
  ];
  let y = 656;
  for (const line of p1Lines) {
    if (line) {
      p1.drawText(line, {
        x: 56,
        y,
        size: line.startsWith('1.') || line.startsWith('2.') || line.startsWith('3.') ? 12 : 11,
        font: line.startsWith('1.') || line.startsWith('2.') || line.startsWith('3.') ? fontBold : fontReg,
        color: rgb(0.1, 0.12, 0.16),
      });
    }
    y -= 24;
  }

  // Page 2
  const p2 = doc.addPage([612, 792]);
  p2.drawText('APPENDIX A — PAYROLL & EMERGENCY CONTACT (SYNTHETIC)', {
    x: 56,
    y: 726,
    size: 14,
    font: fontBold,
    color: rgb(0.08, 0.14, 0.24),
  });
  const p2Lines = [
    'Payroll Audit Contact: payroll-audit@acme-legal.example',
    'Emergency Hotline: +852 5550 1234',
    'Secondary Email: compliance-test@acme-legal.example',
    '',
    'Every redacted page is rasterized at 150-300 DPI and re-verified with pdf.js',
    'so zero selectable text or /Info metadata survives in the exported PDF.',
  ];
  let y2 = 674;
  for (const line of p2Lines) {
    if (line) {
      p2.drawText(line, {
        x: 56,
        y: y2,
        size: 11,
        font: fontReg,
        color: rgb(0.1, 0.12, 0.16),
      });
    }
    y2 -= 24;
  }

  return await doc.save({ useObjectStreams: false });
}

