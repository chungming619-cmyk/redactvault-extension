/**
 * Generates strictly synthetic PDF test fixtures inside test/fixtures/ (NEVER real personal data).
 */
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { chromium } from 'playwright-core';

const FIXTURES_DIR = path.resolve('test/fixtures');
fs.mkdirSync(FIXTURES_DIR, { recursive: true });

async function makeContractPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Deliberately embed rich metadata so tests prove metadata stripping works
  doc.setTitle('Synthetic Confidential Engagement Agreement');
  doc.setAuthor('Alice Morgan (Synthetic Test Author)');
  doc.setSubject('PII Redaction Verification Fixture');
  doc.setKeywords(['confidential', 'synthetic-fixture', 'obsidian']);
  doc.setCreator('RedactVault Fixture Generator');
  doc.setProducer('pdf-lib Synthetic Producer');

  const p1 = doc.addPage([612, 792]);
  const lines1 = [
    { text: 'SYNTHETIC ENGAGEMENT AGREEMENT (TEST DATA ONLY)', font: bold, size: 15, y: 730 },
    { text: 'Matter Code: PROJECT-OBSIDIAN', font, size: 12, y: 690 },
    { text: 'Primary Contact: Alice Morgan', font, size: 12, y: 660 },
    { text: 'Email Address: alice.morgan@example.com', font, size: 12, y: 632 },
    { text: 'Phone Number: +1 (555) 234-8891', font, size: 12, y: 604 },
    { text: 'Payment Card (Luhn Test): 4111-1111-1111-1111', font, size: 12, y: 576 },
    { text: 'Tax Identifier (Synthetic SSN): 123-45-6789', font, size: 12, y: 548 },
    { text: 'Wire IBAN (ISO Test): GB82 WEST 1234 5698 7654 32', font, size: 12, y: 520 },
    { text: 'Manual Secret Clause: ZEBRA-VAULT-9942', font: bold, size: 12, y: 468 },
    { text: 'Public boilerplate line that MUST remain readable after export.', font, size: 11, y: 420 },
  ];
  for (const line of lines1) {
    p1.drawText(line.text, { x: 56, y: line.y, size: line.size, font: line.font, color: rgb(0.08, 0.08, 0.1) });
  }

  const p2 = doc.addPage([612, 792]);
  p2.drawText('PAGE 2 — UNREDACTED SUMMARY APPENDIX', { x: 56, y: 730, size: 14, font: bold, color: rgb(0.08, 0.08, 0.1) });
  p2.drawText('This page intentionally contains zero PII and stays clean.', { x: 56, y: 690, size: 12, font, color: rgb(0.15, 0.15, 0.18) });
  p2.drawText('Reference: PUBLIC-SUMMARY-OK-2026', { x: 56, y: 660, size: 12, font, color: rgb(0.15, 0.15, 0.18) });

  const bytes = await doc.save();
  fs.writeFileSync(path.join(FIXTURES_DIR, 'synthetic-pii-contract.pdf'), bytes);
  console.log(`Created synthetic-pii-contract.pdf (${bytes.length} bytes)`);
}

async function makeFivePagePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  for (let i = 1; i <= 5; i++) {
    const p = doc.addPage([612, 792]);
    p.drawText(`Synthetic Multi-Page Test — Page ${i} of 5`, { x: 56, y: 720, size: 16, font: bold, color: rgb(0.1, 0.1, 0.12) });
    p.drawText(`Contact email: user${i}@example.com`, { x: 56, y: 675, size: 12, font, color: rgb(0.1, 0.1, 0.12) });
    p.drawText('Used to verify the Free tier 3-page export limit and Pro unlimited export.', { x: 56, y: 645, size: 11, font, color: rgb(0.25, 0.25, 0.3) });
  }

  const bytes = await doc.save();
  fs.writeFileSync(path.join(FIXTURES_DIR, 'synthetic-5page.pdf'), bytes);
  console.log(`Created synthetic-5page.pdf (${bytes.length} bytes)`);
}

async function makeAppendixPdf() {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([612, 792]);
  p.drawText('APPENDIX A — SYNTHETIC MERGE TARGET', { x: 56, y: 720, size: 15, font: bold, color: rgb(0.08, 0.08, 0.1) });
  p.drawText('Appendix email: appendix.team@example.com', { x: 56, y: 675, size: 12, font, color: rgb(0.1, 0.1, 0.12) });
  const bytes = await doc.save();
  fs.writeFileSync(path.join(FIXTURES_DIR, 'synthetic-appendix.pdf'), bytes);
  console.log(`Created synthetic-appendix.pdf (${bytes.length} bytes)`);
}

async function makeScannedInvoicePdf() {
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--headless=new', '--disable-gpu'],
  });
  let pngBuf;
  try {
    const page = await browser.newPage({ viewport: { width: 1240, height: 1600 } });
    await page.setContent(`
      <!doctype html>
      <html>
        <body style="margin:0;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#111;">
          <div style="padding:110px 90px;">
            <h1 style="font-size:56px;margin:0 0 28px;letter-spacing:1px;">INVOICE 9001</h1>
            <p style="font-size:32px;line-height:1.8;margin:0;">
              SYNTHETIC SCANNED DOCUMENT — NO TEXT LAYER<br><br>
              Vendor: Northstar Legal Services (Test)<br>
              EMAIL: legal-ops@example.com<br>
              PHONE: 555-019-2834<br>
              TOTAL DUE: USD 1,450.00<br><br>
              Please remit payment within 30 days.
            </p>
          </div>
        </body>
      </html>
    `);
    pngBuf = await page.screenshot({ type: 'png' });
  } finally {
    await browser.close();
  }

  const doc = await PDFDocument.create();
  const img = await doc.embedPng(pngBuf);
  const p = doc.addPage([612, 792]);
  p.drawImage(img, { x: 0, y: 0, width: 612, height: 792 });
  const bytes = await doc.save();
  fs.writeFileSync(path.join(FIXTURES_DIR, 'synthetic-scanned-invoice.pdf'), bytes);
  console.log(`Created synthetic-scanned-invoice.pdf (${bytes.length} bytes, image-only zero text layer)`);
}

async function main() {
  await makeContractPdf();
  await makeFivePagePdf();
  await makeAppendixPdf();
  await makeScannedInvoicePdf();
  console.log('All synthetic fixtures generated in test/fixtures/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
