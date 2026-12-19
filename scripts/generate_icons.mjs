import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ICONS_DIR = path.resolve('src/icons');
fs.mkdirSync(ICONS_DIR, { recursive: true });

// Minimal pure-Node PNG encoder for crisp anti-aliased RGBA icons
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

function blendPixel(rgba, idx, r, g, b, a) {
  const srcA = clamp(a);
  const dstA = rgba[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

// Signed distance to a rounded rectangle centered at (0,0)
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Signed distance to RedactVault shield silhouette (normalized [-1, 1])
function sdShield(nx, ny) {
  const x = Math.abs(nx);
  if (ny < -0.78) return Math.hypot(Math.max(0, x - 0.62), -0.78 - ny);
  if (ny <= -0.05) {
    // Upper gently curving walls
    const halfW = 0.72 - 0.04 * ((ny + 0.78) / 0.73);
    const topD = -0.78 - ny;
    const sideD = x - halfW;
    return Math.max(topD, sideD);
  }
  // Lower tapered curve converging smoothly to bottom point (0, 0.86)
  const t = clamp((ny + 0.05) / 0.91, 0, 1.3);
  const halfW = Math.max(0, 0.68 * Math.pow(Math.max(0, 1 - t), 0.78));
  const sideD = (x - halfW) * 0.82;
  const botD = ny - 0.86;
  return Math.max(sideD, botD);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4; // 4x4 supersampling for razor-sharp edges
  const invSamples = 1 / (samples * samples);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (px + (sx + 0.5) / samples) / size;
          const v = (py + (sy + 0.5) / samples) / size;
          const nx = u * 2 - 1;
          const ny = v * 2 - 1;

          let r = 0, g = 0, b = 0, a = 0;

          // 1. Rounded slate-navy app badge background
          const bgD = sdRoundedBox(nx, ny, 0.94, 0.94, 0.36);
          if (bgD <= 0) {
            // Subtle legal-navy vertical gradient (#1E3A5F -> #0F1E34)
            const t = clamp((ny + 1) * 0.5);
            r = Math.round(30 - 15 * t);
            g = Math.round(58 - 28 * t);
            b = Math.round(95 - 43 * t);
            a = 1;

            // Subtle inner highlight border
            if (bgD > -0.06) {
              r = Math.round(r * 0.72 + 120 * 0.28);
              g = Math.round(g * 0.72 + 160 * 0.28);
              b = Math.round(b * 0.72 + 210 * 0.28);
            }
          }

          // 2. Crisp ivory document shield
          const shD = sdShield(nx * 1.12, (ny - 0.01) * 1.08);
          if (shD <= 0) {
            const t = clamp((ny + 0.8) / 1.6);
            r = Math.round(248 - 18 * t);
            g = Math.round(250 - 18 * t);
            b = Math.round(252 - 14 * t);
            a = 1;

            // Shield subtle edge tint
            if (shD > -0.045) {
              r = 180;
              g = 198;
              b = 220;
            }
          }

          // 3. Document lines + burned redaction bar inside shield
          if (shD <= -0.08) {
            // Top subtle slate line
            if (sdRoundedBox(nx + 0.08, ny + 0.36, 0.28, 0.055, 0.025) <= 0) {
              r = 71; g = 85; b = 105; a = 1;
            }
            // Middle main PIXEL-BURN black redaction bar (spanning prominently)
            if (sdRoundedBox(nx, ny + 0.02, 0.44, 0.12, 0.03) <= 0) {
              r = 11; g = 17; b = 32; a = 1;
            }
            // Gold/amber lock accent notch on right side of bar
            if (sdRoundedBox(nx - 0.28, ny + 0.02, 0.09, 0.055, 0.015) <= 0) {
              r = 217; g = 158; b = 46; a = 1;
            }
            // Lower short line
            if (sdRoundedBox(nx + 0.14, ny - 0.30, 0.20, 0.055, 0.025) <= 0) {
              r = 100; g = 116; b = 139; a = 1;
            }
            // Green shield check dot bottom center
            if (Math.hypot(nx - 0.24, ny - 0.31) <= 0.09) {
              r = 5; g = 150; b = 105; a = 1;
            }
          }

          // 4. Bold outer black bar break-through at 48/128 for crisp legibility at 16px too
          if (size <= 24 && sdRoundedBox(nx, ny + 0.02, 0.56, 0.15, 0.04) <= 0) {
            r = 11; g = 17; b = 32; a = 1;
            if (sdRoundedBox(nx - 0.30, ny + 0.02, 0.11, 0.06, 0.02) <= 0) {
              r = 234; g = 179; b = 8; a = 1;
            }
          }

          accR += r * a;
          accG += g * a;
          accB += b * a;
          accA += a;
        }
      }

      const outA = accA * invSamples;
      const idx = (py * size + px) * 4;
      if (outA > 0) {
        rgba[idx] = Math.round(accR / accA);
        rgba[idx + 1] = Math.round(accG / accA);
        rgba[idx + 2] = Math.round(accB / accA);
        rgba[idx + 3] = Math.round(outA * 255);
      }
    }
  }

  return encodePng(size, size, rgba);
}

// Also save a clean SVG source icon for reference
const svgSource = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1E3A5F"/>
      <stop offset="100%" stop-color="#0F1E34"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="120" height="120" rx="26" fill="url(#bg)"/>
  <path d="M64 18 L100 28 C100 62 96 86 64 108 C32 86 28 62 28 28 Z" fill="#F4F7FA" stroke="#B4C6DC" stroke-width="2"/>
  <rect x="41" y="40" width="34" height="7" rx="3.5" fill="#475569"/>
  <rect x="35" y="57" width="58" height="16" rx="3" fill="#0B1120"/>
  <rect x="75" y="61.5" width="12" height="7" rx="1.5" fill="#D99E2E"/>
  <rect x="41" y="81" width="24" height="7" rx="3.5" fill="#64748B"/>
  <circle cx="80" cy="84.5" r="6.5" fill="#059669"/>
</svg>
`;
fs.writeFileSync(path.join(ICONS_DIR, 'icon.svg'), svgSource, 'utf8');

for (const size of [16, 48, 128]) {
  const png = renderIcon(size);
  const out = path.join(ICONS_DIR, `icon${size}.png`);
  fs.writeFileSync(out, png);
  console.log(`Generated ${out} (${png.length} bytes, ${size}x${size})`);
}
