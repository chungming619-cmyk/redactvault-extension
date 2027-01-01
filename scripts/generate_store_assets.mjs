/**
 * Generates Chrome Web Store visual assets (strict 24-bit RGB PNG, NO alpha channel):
 *   - dist/promo-440x280.png (exact 440x280 RGB PNG)
 *   - dist/store-screenshots/*.png (4 exact 1280x800 RGB PNGs derived from test/output/*.png)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const DIST_DIR = path.resolve('dist');
const SCREENSHOTS_OUT = path.join(DIST_DIR, 'store-screenshots');
const E2E_OUT = path.resolve('test/output');
const ICON_128 = path.resolve('src/icons/icon128.png');
const PROMO_RAW = path.join(E2E_OUT, 'promo-raw-440x280.png');
const PROMO_OUT = path.join(DIST_DIR, 'promo-440x280.png');

fs.mkdirSync(SCREENSHOTS_OUT, { recursive: true });
fs.mkdirSync(E2E_OUT, { recursive: true });

function readPngIhdr(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    assert.equal(buf[i], sig[i], `${filePath}: invalid PNG signature`);
  }
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR', `${filePath}: missing IHDR`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25], // 2 = RGB (no alpha), 6 = RGBA
  };
}

function toRgbPng(srcPath, dstPath, width, height) {
  try {
    const py = `
from PIL import Image, ImageOps
img = Image.open(${JSON.stringify(srcPath)})
if img.mode in ("RGBA", "LA", "P"):
    bg = Image.new("RGB", img.size, (11, 13, 17))
    rgba = img.convert("RGBA")
    bg.paste(rgba, mask=rgba.split()[3])
    img = bg
else:
    img = img.convert("RGB")
if img.size != (${width}, ${height}):
    img = ImageOps.fit(img, (${width}, ${height}), method=Image.Resampling.LANCZOS)
img.save(${JSON.stringify(dstPath)}, format="PNG", optimize=True)
`;
    execFileSync('python3', ['-c', py], { stdio: 'pipe' });
    return;
  } catch {
    // Fallback on macOS without Pillow: CoreGraphics via swift writes strict 24-bit RGB PNG (no alpha)
    const swiftCode = `
import Foundation
import ImageIO
import CoreGraphics
let src = URL(fileURLWithPath: CommandLine.arguments[1])
let dst = URL(fileURLWithPath: CommandLine.arguments[2])
let w = Int(CommandLine.arguments[3])!
let h = Int(CommandLine.arguments[4])!
guard let srcImg = CGImageSourceCreateWithURL(src as CFURL, nil).flatMap({ CGImageSourceCreateImageAtIndex($0, 0, nil) }) else { exit(1) }
let cs = CGColorSpaceCreateDeviceRGB()
guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { exit(1) }
ctx.setFillColor(red: 11/255, green: 13/255, blue: 17/255, alpha: 1)
ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
ctx.interpolationQuality = .high
ctx.draw(srcImg, in: CGRect(x: 0, y: 0, width: w, height: h))
guard let outImg = ctx.makeImage(), let dest = CGImageDestinationCreateWithURL(dst as CFURL, "public.png" as CFString, 1, nil) else { exit(1) }
CGImageDestinationAddImage(dest, outImg, nil)
guard CGImageDestinationFinalize(dest) else { exit(1) }
`;
    execFileSync('swift', ['-e', swiftCode, srcPath, dstPath, String(width), String(height)], { stdio: 'inherit' });
  }
}

async function renderPromoTile() {
  const iconB64 = fs.readFileSync(ICON_128).toString('base64');
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 440px;
    height: 280px;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    background: #0B0D11;
    color: #F5F6F8;
  }
  .canvas {
    position: relative;
    width: 440px;
    height: 280px;
    overflow: hidden;
    padding: 18px 22px 14px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    background-image: radial-gradient(rgba(255, 255, 255, 0.07) 1px, transparent 1px);
    background-size: 18px 18px;
  }
  .glow {
    position: absolute;
    right: -40px;
    top: -40px;
    width: 220px;
    height: 220px;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(255, 255, 255, 0.07) 0%, transparent 70%);
    pointer-events: none;
  }
  .main {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    margin-top: 4px;
  }
  .left {
    width: 236px;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #D1D5DB;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 0.06em;
    margin-bottom: 8px;
  }
  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #10B981;
  }
  .brand-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
  }
  .brand-row img {
    width: 44px;
    height: 44px;
    border-radius: 10px;
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.4);
  }
  h1 {
    font-size: 27px;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 1;
    color: #FFFFFF;
  }
  .tagline {
    font-size: 12.5px;
    line-height: 1.45;
    color: #CBD5E1;
    font-weight: 500;
    margin-top: 6px;
  }
  .features {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 9px;
  }
  .chip {
    font-size: 9.5px;
    font-weight: 600;
    padding: 3px 7px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(148, 163, 184, 0.28);
    color: #E2E8F0;
  }
  .doc-card {
    position: relative;
    width: 140px;
    background: #F8FAFC;
    border-radius: 10px;
    padding: 13px 12px 14px;
    box-shadow: 0 14px 28px rgba(0, 0, 0, 0.45);
    border: 1px solid #CBD5E1;
    transform: rotate(2.5deg);
    flex-shrink: 0;
  }
  .doc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 9px;
  }
  .doc-title {
    width: 58px;
    height: 6px;
    border-radius: 3px;
    background: #1E3A5F;
  }
  .doc-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #D97706;
  }
  .line {
    height: 5px;
    border-radius: 2.5px;
    background: #CBD5E1;
    margin-bottom: 8px;
  }
  .burn {
    height: 11px;
    border-radius: 2px;
    background: #0B1120;
    margin-bottom: 8px;
    position: relative;
  }
  .burn-gold {
    position: absolute;
    right: 4px;
    top: 3px;
    width: 12px;
    height: 5px;
    border-radius: 1px;
    background: #D99E2E;
  }
  .amber {
    height: 10px;
    width: 78%;
    border-radius: 2px;
    background: rgba(245, 158, 11, 0.28);
    border: 1.5px dashed #D97706;
    margin-bottom: 8px;
  }
  .verified-badge {
    position: absolute;
    right: -8px;
    bottom: -10px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: #065F46;
    color: #ECFDF5;
    border: 1.5px solid #10B981;
    border-radius: 999px;
    padding: 3px 8px;
    font-size: 9px;
    font-weight: 700;
    box-shadow: 0 6px 14px rgba(0, 0, 0, 0.35);
    transform: rotate(-2.5deg);
    white-space: nowrap;
  }
  .footer {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 10px;
    border-top: 1px solid rgba(148, 163, 184, 0.22);
    font-size: 10px;
    color: #94A3B8;
  }
  .footer strong {
    color: #E2E8F0;
    font-weight: 600;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="glow"></div>
    <div class="main">
      <div class="left">
        <div class="pill"><span class="dot"></span> 100% LOCAL · ZERO UPLOAD</div>
        <div class="brand-row">
          <img src="data:image/png;base64,${iconB64}" alt="RedactVault icon" />
          <h1>RedactVault</h1>
        </div>
        <p class="tagline">Pixel-Burn PDF Redaction<br/>Offline OCR &amp; PDF Merge</p>
        <div class="features">
          <span class="chip">0 Text Survives</span>
          <span class="chip">Offline WASM OCR</span>
          <span class="chip">Metadata Scrub</span>
        </div>
      </div>

      <div class="doc-card">
        <div class="doc-head">
          <div class="doc-title"></div>
          <div class="doc-dot"></div>
        </div>
        <div class="line" style="width:94%;"></div>
        <div class="burn" style="width:88%;"><div class="burn-gold"></div></div>
        <div class="line" style="width:72%;"></div>
        <div class="amber"></div>
        <div class="burn" style="width:96%;"></div>
        <div class="line" style="width:60%;margin-bottom:4px;"></div>
        <div class="verified-badge">✓ Verified · 0 Leaked</div>
      </div>
    </div>

    <div class="footer">
      <span><strong>Manifest V3</strong> · offscreen &amp; storage only</span>
      <span>CM Tools</span>
    </div>
  </div>
</body>
</html>`;

  const chromePath =
    process.env.CHROME_PATH ||
    (fs.existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/google-chrome');
  const browser = await chromium.launch({
    executablePath: chromePath,
    args: ['--no-sandbox', '--headless=new', '--disable-gpu'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'load' });
    await page.locator('.canvas').screenshot({ path: PROMO_RAW, type: 'png' });
  } finally {
    await browser.close();
  }

  toRgbPng(PROMO_RAW, PROMO_OUT, 440, 280);
  const meta = readPngIhdr(PROMO_OUT);
  assert.equal(meta.width, 440);
  assert.equal(meta.height, 280);
  assert.equal(meta.colorType, 2, `promo PNG must be RGB (colorType 2), got ${meta.colorType}`);
  console.log(`  PASS: ${path.relative(process.cwd(), PROMO_OUT)} (${meta.width}x${meta.height}, RGB colorType=${meta.colorType}, ${fs.statSync(PROMO_OUT).size} B)`);
}

function buildScreenshots() {
  const mappings = [
    ['01-workbench-empty-light.png', '01-workbench-light.png'],
    ['02-amber-pii-review.png', '02-pii-scan-human-review.png'],
    ['03-green-verified-export.png', '03-pixel-burn-verified.png'],
    ['04-dark-local-ocr.png', '04-local-ocr-dark-mode.png'],
  ];

  for (const [srcName, dstName] of mappings) {
    const src = path.join(E2E_OUT, srcName);
    const dst = path.join(SCREENSHOTS_OUT, dstName);
    assert.ok(fs.existsSync(src), `Missing E2E screenshot: ${src}. Run npm run test:e2e first.`);
    toRgbPng(src, dst, 1280, 800);
    const meta = readPngIhdr(dst);
    assert.equal(meta.width, 1280);
    assert.equal(meta.height, 800);
    assert.equal(meta.colorType, 2, `${dstName} must be RGB (colorType 2), got ${meta.colorType}`);
    console.log(`  PASS: ${path.relative(process.cwd(), dst)} (${meta.width}x${meta.height}, RGB colorType=${meta.colorType}, ${fs.statSync(dst).size} B)`);
  }
}

async function main() {
  console.log('=== Generating RedactVault Chrome Web Store Assets ===');
  await renderPromoTile();
  buildScreenshots();
  console.log('All CWS visual assets generated and verified as 24-bit RGB PNG (no alpha).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
