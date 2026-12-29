import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const EXT_DIR = path.resolve('dist/extension');
const ZIP_PATH = path.resolve('dist/redactvault-mv3.zip');
const isDevCheck = process.env.REDACTVAULT_DEV === '1';

const ALLOWED_URL_PATTERNS = [
  /^https:\/\/api\.polar\.sh\/v1\/customer-portal\/license-keys/,
  /^https:\/\/buy\.polar\.sh\/polar_cl_lIBSr0e6HHHTtzcQ6pGY1AvFJ4RJ6MJOkhGN12Q1exH$/,
  /^https:\/\/buy\.polar\.sh\/polar_cl_Ow1gvMINa9SfptpI7T1bsluZEfSXtadwJJ7Hg2hqT7N$/,
  /^https:\/\/github\.com\//,
  /^https?:\/\/www\.w3\.org\//,
  /^https?:\/\/www\.xfa\.org\//,
  /^https?:\/\/ns\.adobe\.com\//,
  /^https?:\/\/www\.apache\.org\/licenses\//,
  /^http:\/\/\$\{[A-Za-z_$][\w$]*\}$/, // pdf.js internal protocol-normalization template literal
  /^https?:\/\/www\.ietf\.org\//,
];

const FORBIDDEN_HOST_OR_EXT = /(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|tessdata\.projectnaptha\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|\.(?:js|mjs|cjs|wasm|traineddata)(?:\.gz)?(?:$|[?#]))/i;

function walk(dir, list = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, list);
    else list.push(full);
  }
  return list;
}

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24) return null;
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) return null;
  }
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function audit() {
  const errors = [];
  const checks = [];

  if (!fs.existsSync(EXT_DIR)) {
    console.error(`FAIL: Build directory missing: ${EXT_DIR}. Run npm run build first.`);
    process.exit(1);
  }

  // 1. Manifest V3 Validation
  const manifestPath = path.join(EXT_DIR, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    errors.push('Missing manifest.json in dist/extension/');
  } else {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest.manifest_version !== 3) errors.push(`manifest_version must be 3, got ${manifest.manifest_version}`);

    const perms = [...(manifest.permissions || [])].sort();
    if (JSON.stringify(perms) !== JSON.stringify(['offscreen', 'storage'])) {
      errors.push(`permissions must be strictly ["offscreen", "storage"], got ${JSON.stringify(manifest.permissions)}`);
    }
    if (manifest.host_permissions?.length) errors.push(`host_permissions must be absent/empty, got ${JSON.stringify(manifest.host_permissions)}`);
    if (manifest.optional_host_permissions?.length) errors.push('optional_host_permissions must be absent/empty');
    if (manifest.content_scripts?.length) errors.push('content_scripts must be absent/empty');

    const expectedCsp = "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'";
    if (manifest.content_security_policy?.extension_pages !== expectedCsp) {
      errors.push(`CSP extension_pages must be "${expectedCsp}", got "${manifest.content_security_policy?.extension_pages}"`);
    }

    const usesMsg = /^__MSG_[A-Za-z0-9_]+__$/.test(manifest.name || '') || /^__MSG_[A-Za-z0-9_]+__$/.test(manifest.description || '');
    if (usesMsg && !manifest.default_locale) {
      errors.push('manifest.json uses __MSG_...__ placeholder without default_locale');
    }
    if (!/^__MSG_[A-Za-z0-9_]+__$/.test(manifest.name || '') && (manifest.name || '').length > 45) {
      errors.push(`name exceeds 45 chars (${manifest.name.length})`);
    }
    if (!/^__MSG_[A-Za-z0-9_]+__$/.test(manifest.description || '') && (manifest.description || '').length > 132) {
      errors.push(`description exceeds 132 chars (${manifest.description.length})`);
    }

    for (const size of [16, 48, 128]) {
      const rel = manifest.icons?.[String(size)];
      if (!rel) {
        errors.push(`Missing icon ${size}x${size} in manifest.json`);
        continue;
      }
      const full = path.join(EXT_DIR, rel);
      if (!fs.existsSync(full)) {
        errors.push(`Icon file missing: ${rel}`);
        continue;
      }
      const dims = readPngDimensions(full);
      if (!dims || dims.width !== size || dims.height !== size) {
        errors.push(`Icon ${rel} has invalid PNG dimensions: ${JSON.stringify(dims)} (expected ${size}x${size})`);
      }
    }
    checks.push('Manifest V3 schema, minimal permissions ["offscreen", "storage"], CSP, and PNG icons (16/48/128)');

    // 1b. Validate MV3 i18n _locales/
    const localesDir = path.join(EXT_DIR, '_locales');
    const requiredLocales = ['en', 'zh_TW', 'de', 'fr', 'es'];
    const localeSummary = [];
    if (!fs.existsSync(localesDir)) {
      errors.push('Missing _locales/ directory in dist/extension/');
    } else {
      for (const loc of requiredLocales) {
        const msgPath = path.join(localesDir, loc, 'messages.json');
        if (!fs.existsSync(msgPath)) {
          errors.push(`Missing required locale file: _locales/${loc}/messages.json`);
        }
      }
      for (const entry of fs.readdirSync(localesDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const loc = entry.name;
        const msgPath = path.join(localesDir, loc, 'messages.json');
        if (!fs.existsSync(msgPath)) {
          errors.push(`Locale directory _locales/${loc}/ missing messages.json`);
          continue;
        }
        try {
          const parsed = JSON.parse(fs.readFileSync(msgPath, 'utf8'));
          const extName = parsed?.extName?.message;
          const extDesc = parsed?.extDesc?.message;
          if (typeof extName !== 'string' || extName.trim().length === 0) {
            errors.push(`_locales/${loc}/messages.json missing non-empty extName.message`);
          } else if (extName.length > 45) {
            errors.push(`_locales/${loc}/messages.json extName exceeds 45 chars (${extName.length}): "${extName}"`);
          }
          if (typeof extDesc !== 'string' || extDesc.trim().length === 0) {
            errors.push(`_locales/${loc}/messages.json missing non-empty extDesc.message`);
          } else if (extDesc.length > 132) {
            errors.push(`_locales/${loc}/messages.json extDesc exceeds 132 chars (${extDesc.length}): "${extDesc}"`);
          }
          localeSummary.push(`${loc} (name:${typeof extName === 'string' ? extName.length : 0}/45, desc:${typeof extDesc === 'string' ? extDesc.length : 0}/132)`);
        } catch (err) {
          errors.push(`_locales/${loc}/messages.json invalid JSON: ${String(err?.message || err)}`);
        }
      }
    }
    checks.push(`i18n _locales validated: ${localeSummary.join(', ')}`);
  }

  // 2. Verify required local vendor files exist
  const requiredVendor = [
    'vendor/pdfjs/pdf.worker.mjs',
    'vendor/tesseract/worker.min.js',
    'vendor/tesseract/tesseract-core-simd-lstm.wasm.js',
    'vendor/tesseract/tesseract-core-lstm.wasm.js',
    'vendor/tesseract/lang-data/eng.traineddata.gz',
  ];
  for (const rel of requiredVendor) {
    if (!fs.existsSync(path.join(EXT_DIR, rel))) {
      errors.push(`Missing required local vendor file: ${rel}`);
    }
  }
  checks.push('Local bundled PDF.js worker, Tesseract.js worker, WASM cores, and eng.traineddata.gz present');

  // 3. Verify zip archive exists
  if (!fs.existsSync(ZIP_PATH)) {
    errors.push(`Missing release archive: ${ZIP_PATH}`);
  } else {
    checks.push('Release package dist/redactvault-mv3.zip present');
  }

  // 4. Full recursive scan of EVERY text file in dist/extension/ (including vendor/)
  const files = walk(EXT_DIR);
  const textExts = new Set(['.js', '.mjs', '.cjs', '.html', '.css', '.json']);
  let scannedCount = 0;

  for (const filePath of files) {
    const ext = path.extname(filePath).toLowerCase();
    if (!textExts.has(ext)) continue;
    scannedCount++;

    const rel = path.relative(EXT_DIR, filePath);
    const content = fs.readFileSync(filePath, 'utf8');

    if (content.includes('00000000-0000-4000-8000-000000000000') || content.includes('https://polar.sh/redactvault')) {
      errors.push(`[PLACEHOLDER_LEAK] ${rel}: contains placeholder Polar org ID or checkout URL`);
    }

    // External URL check
    const urlMatches = content.match(/https?:\/\/[^\s"'`\\)>,;]+/g) || [];
    for (const rawUrl of urlMatches) {
      const url = rawUrl.replace(/[.]+$/, '');
      if (FORBIDDEN_HOST_OR_EXT.test(url)) {
        errors.push(`[FORBIDDEN_URL] ${rel}: ${url}`);
        continue;
      }
      const allowed = ALLOWED_URL_PATTERNS.some((re) => re.test(url));
      if (!allowed) {
        errors.push(`[DISALLOWED_URL] ${rel}: ${url}`);
      }
    }

    // JS dangerous dynamic evaluation & syntax check
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
      try {
        execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
      } catch (err) {
        const msg = String(err?.stderr || err?.message || err).split('\n').find((l) => l.includes('Error')) || 'Syntax check failed';
        errors.push(`[SYNTAX_ERROR] ${rel}: ${msg.trim()}`);
      }
      if (/\beval\s*\(/.test(content)) {
        errors.push(`[EVAL] ${rel}: contains eval(`);
      }
      if (/\bnew\s+Function\s*\(/.test(content)) {
        errors.push(`[NEW_FUNCTION] ${rel}: contains new Function(`);
      }
      if (/(?<![.\w$])Function\s*\(\s*["']/.test(content)) {
        errors.push(`[FUNCTION_CTOR] ${rel}: contains Function("...")`);
      }
      if (!isDevCheck && (rel === 'workbench.js' || rel === 'background.js' || rel === 'offscreen.js')) {
        if (content.includes('redactvault_dev_pro') || content.includes('__REDACTVAULT_DEV_LICENSE__')) {
          errors.push(`[DEV_BYPASS_LEAK] ${rel}: dev license toggle leaked into production build`);
        }
      }
    }

    // HTML inline script / remote script / inline handler checks
    if (ext === '.html') {
      if (/<script[^>]+src\s*=\s*["']https?:/i.test(content)) {
        errors.push(`[REMOTE_SCRIPT] ${rel}: contains remote <script src="http...">`);
      }
      const scriptBlocks = content.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi);
      for (const m of scriptBlocks) {
        const attrs = m[1] || '';
        const body = (m[2] || '').trim();
        if (!/\bsrc\s*=/.test(attrs) && body.length > 0) {
          errors.push(`[INLINE_SCRIPT] ${rel}: contains inline <script> body`);
        }
      }
      if (/\son[a-z]+\s*=\s*["']/i.test(content)) {
        errors.push(`[INLINE_HANDLER] ${rel}: contains inline on*= event handler`);
      }
    }
  }
  checks.push(`Scanned ${scannedCount} built text/JS/MJS/HTML/CSS/JSON files (including vendor/)`);

  console.log('=== RedactVault MV3 Compliance Audit ===');
  for (const c of checks) console.log(`  PASS: ${c}`);

  if (errors.length > 0) {
    console.error(`\nFAIL: ${errors.length} violation(s) found:`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log('\nAUDIT PASSED: 0 violations (strict MV3 & air-gap compliance verified).');
}

audit();
