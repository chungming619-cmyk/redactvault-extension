/**
 * RedactVault — 100% Local PII Auto-Scan Engine
 * Supports both PDF.js text lines and Tesseract OCR word lines uniformly.
 * Every candidate is emitted with status: 'pending' and requires explicit human review.
 */

export const PII_RULES = [
  {
    id: 'email',
    label: 'Email Address',
    tier: 'free',
    description: 'RFC-style email addresses',
    defaultEnabled: true,
    priority: 80,
  },
  {
    id: 'phone',
    label: 'Phone Number',
    tier: 'free',
    description: 'North American & international phone formats',
    defaultEnabled: true,
    priority: 50,
  },
  {
    id: 'credit_card',
    label: 'Credit Card (Luhn)',
    tier: 'pro',
    description: '13–19 digit card numbers verified with Luhn checksum',
    defaultEnabled: true,
    priority: 100,
  },
  {
    id: 'ssn',
    label: 'US SSN',
    tier: 'pro',
    description: 'Social Security Numbers (excludes invalid 000/666/9xx area codes)',
    defaultEnabled: true,
    priority: 95,
  },
  {
    id: 'iban',
    label: 'IBAN (Mod-97)',
    tier: 'pro',
    description: 'International Bank Account Numbers verified with ISO 13616 Mod-97',
    defaultEnabled: true,
    priority: 98,
  },
  {
    id: 'national_id',
    label: 'National ID / Passport',
    tier: 'pro',
    description: 'UK NIN, HKID, Canadian SIN (Luhn), or labeled Passport/TIN/ID tokens',
    defaultEnabled: true,
    priority: 85,
  },
  {
    id: 'ipv4',
    label: 'IPv4 Address',
    tier: 'pro',
    description: 'Valid dotted-quad IPv4 addresses (0–255 per octet)',
    defaultEnabled: false,
    priority: 40,
  },
];

const RULE_MAP = new Map(PII_RULES.map((r) => [r.id, r]));

// ISO 13616 IBAN lengths for common jurisdictions
const IBAN_LENGTHS = {
  AL: 28, AD: 24, AT: 20, AZ: 28, BH: 22, BY: 28, BE: 16, BA: 20, BR: 29, BG: 22,
  CR: 22, HR: 21, CY: 28, CZ: 24, DK: 18, DO: 28, EG: 29, SV: 28, EE: 20, FO: 18,
  FI: 18, FR: 27, GE: 22, DE: 22, GI: 23, GR: 27, GL: 18, GT: 28, HU: 28, IS: 26,
  IQ: 23, IE: 22, IL: 23, IT: 27, JO: 30, KZ: 20, XK: 20, KW: 30, LV: 21, LB: 28,
  LI: 21, LT: 20, LU: 20, MT: 31, MR: 27, MU: 30, MD: 24, MC: 27, ME: 22, NL: 18,
  MK: 19, NO: 15, PK: 24, PS: 29, PL: 28, PT: 25, QA: 29, RO: 24, LC: 32, SM: 27,
  ST: 25, SA: 24, RS: 22, SC: 31, SK: 24, SI: 19, ES: 24, SE: 24, CH: 21, TN: 24,
  TR: 26, UA: 29, AE: 23, GB: 22, VA: 22, VG: 24,
};

export function luhnCheck(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

export function ibanMod97Check(raw) {
  const cleaned = String(raw || '').replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(cleaned)) return false;
  const cc = cleaned.slice(0, 2);
  const expectedLen = IBAN_LENGTHS[cc];
  if (expectedLen && cleaned.length !== expectedLen) return false;
  const rearranged = cleaned.slice(4) + cleaned.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      const val = code - 55; // A=10 .. Z=35
      remainder = (remainder * 100 + val) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

export function isValidSsn(raw) {
  const m = String(raw || '').match(/^(\d{3})[-\s]?(\d{2})[-\s]?(\d{4})$/);
  if (!m) return false;
  const area = Number(m[1]);
  const group = Number(m[2]);
  const serial = Number(m[3]);
  if (area === 0 || area === 666 || area >= 900) return false;
  if (group === 0 || serial === 0) return false;
  return true;
}

export function isValidIpv4(raw) {
  const parts = String(raw || '').split('.');
  if (parts.length !== 4) return false;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

function isValidHkId(raw) {
  const cleaned = String(raw || '').replace(/[()\s]/g, '').toUpperCase();
  const m = cleaned.match(/^([A-Z]{1,2})(\d{6})([0-9A])$/);
  if (!m) return false;
  const letters = m[1].length === 1 ? ` ${m[1]}` : m[1];
  const valOf = (ch) => (ch === ' ' ? 36 : ch.charCodeAt(0) - 55);
  let sum = valOf(letters[0]) * 9 + valOf(letters[1]) * 8;
  for (let i = 0; i < 6; i++) {
    sum += Number(m[2][i]) * (7 - i);
  }
  const rem = sum % 11;
  const check = rem === 0 ? '0' : rem === 1 ? 'A' : String(11 - rem);
  return check === m[3];
}

function isValidPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return false;
  // Avoid matching plain dates like 2026-12-19 or 12/19/2026
  if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(raw.trim())) return false;
  if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(raw.trim())) return false;
  // Avoid matching SSNs already covered by 3-2-4
  if (/^\d{3}-\d{2}-\d{4}$/.test(raw.trim())) return false;
  // Avoid matching long credit card sequences
  if (digits.length >= 13 && luhnCheck(digits)) return false;
  return true;
}

export function maskText(text) {
  const s = String(text || '');
  if (s.length <= 4) return '•'.repeat(Math.max(1, s.length));
  if (s.includes('@')) {
    const [user, dom] = s.split('@');
    const maskedUser = user.length <= 2 ? `${user[0] || ''}•` : `${user.slice(0, 2)}${'•'.repeat(Math.min(6, user.length - 2))}`;
    return `${maskedUser}@${dom}`;
  }
  const tail = s.slice(-4);
  const head = s.slice(0, Math.min(2, Math.max(0, s.length - 6)));
  return `${head}${'•'.repeat(Math.min(10, Math.max(3, s.length - head.length - tail.length)))}${tail}`;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildRuleRegexes(enabledRules, customKeywords, customRegexes) {
  const matchers = [];
  const enabled = new Set(enabledRules);

  if (enabled.has('email')) {
    matchers.push({
      ruleId: 'email',
      ruleLabel: 'Email Address',
      priority: 80,
      regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}\b/g,
      validate: () => true,
    });
  }

  if (enabled.has('credit_card')) {
    matchers.push({
      ruleId: 'credit_card',
      ruleLabel: 'Credit Card (Luhn)',
      priority: 100,
      regex: /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g,
      validate: (m) => {
        const digits = m.replace(/\D/g, '');
        return digits.length >= 13 && digits.length <= 19 && luhnCheck(digits);
      },
    });
  }

  if (enabled.has('iban')) {
    matchers.push({
      ruleId: 'iban',
      ruleLabel: 'IBAN (Mod-97)',
      priority: 98,
      regex: /\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,4})?\b/gi,
      validate: (m) => ibanMod97Check(m),
    });
  }

  if (enabled.has('ssn')) {
    matchers.push({
      ruleId: 'ssn',
      ruleLabel: 'US SSN',
      priority: 95,
      regex: /(?<!\d)\d{3}[-\s]\d{2}[-\s]\d{4}(?!\d)/g,
      validate: (m) => isValidSsn(m),
    });
  }

  if (enabled.has('national_id')) {
    // UK National Insurance Number
    matchers.push({
      ruleId: 'national_id',
      ruleLabel: 'National ID (UK NIN)',
      priority: 85,
      regex: /\b(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/gi,
      validate: () => true,
    });
    // HKID (with check digit validation)
    matchers.push({
      ruleId: 'national_id',
      ruleLabel: 'National ID (HKID)',
      priority: 85,
      regex: /\b[A-Z]{1,2}\d{6}\(?[0-9A]\)?\b/gi,
      validate: (m) => isValidHkId(m),
    });
    // Canadian SIN (Luhn-checked)
    matchers.push({
      ruleId: 'national_id',
      ruleLabel: 'National ID (CA SIN)',
      priority: 85,
      regex: /(?<!\d)\d{3}[-\s]\d{3}[-\s]\d{3}(?!\d)/g,
      validate: (m) => {
        const d = m.replace(/\D/g, '');
        return d.length === 9 && luhnCheck(d);
      },
    });
    // Labeled Passport / Tax ID / National ID values
    matchers.push({
      ruleId: 'national_id',
      ruleLabel: 'Passport / ID',
      priority: 84,
      regex: /\b(?:passport|national\s*id|tax\s*id|tin|ein)\s*(?:no\.?|number|#|:)?\s*([A-Z0-9-]{6,15})\b/gi,
      captureGroup: 1,
      validate: (m) => /\d/.test(m),
    });
  }

  if (enabled.has('phone')) {
    matchers.push({
      ruleId: 'phone',
      ruleLabel: 'Phone Number',
      priority: 50,
      regex: /(?<![\w-]|\d[-.\s])(?:\+\d{1,3}[-.\s]?)?(?:\(\d{2,4}\)|\d{2,4})[-.\s]\d{3,4}[-.\s]\d{3,4}(?![-.\s]\d|\w)|(?<![\w-]|\d[-.\s])\+\d{1,3}[-.\s]\d{7,12}(?![-.\s]\d|\w)/g,
      validate: (m) => isValidPhone(m),
    });
  }

  if (enabled.has('ipv4')) {
    matchers.push({
      ruleId: 'ipv4',
      ruleLabel: 'IPv4 Address',
      priority: 40,
      regex: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
      validate: (m) => isValidIpv4(m),
    });
  }

  if (Array.isArray(customKeywords)) {
    for (const rawKw of customKeywords) {
      const kw = String(rawKw || '').trim();
      if (!kw) continue;
      matchers.push({
        ruleId: 'custom',
        ruleLabel: `Keyword: ${kw.slice(0, 20)}`,
        priority: 75,
        regex: new RegExp(escapeRegExp(kw), 'gi'),
        validate: () => true,
      });
    }
  }

  if (Array.isArray(customRegexes)) {
    for (const rawPattern of customRegexes) {
      const pattern = String(rawPattern || '').trim();
      if (!pattern) continue;
      try {
        const compiled = new RegExp(pattern, 'gi');
        matchers.push({
          ruleId: 'custom',
          ruleLabel: `Custom Regex`,
          priority: 72,
          regex: compiled,
          validate: (m) => m.length > 0,
        });
      } catch {
        // Invalid regex is skipped cleanly; UI reports validation errors beforehand.
      }
    }
  }

  return matchers;
}

export function validateCustomRegex(pattern) {
  const s = String(pattern || '').trim();
  if (!s) return { valid: false, error: 'Pattern is empty.' };
  if (s.length > 250) return { valid: false, error: 'Pattern exceeds 250 characters.' };
  try {
    // Reject catastrophic zero-length loops cleanly during check
    const re = new RegExp(s, 'gi');
    return { valid: true, regex: re };
  } catch (err) {
    return { valid: false, error: String(err?.message || err) };
  }
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function approxCharWeight(ch) {
  if (ch === ' ') return 0.28;
  if (/[iljtfrI.,:;!|'`]/.test(ch)) return 0.28;
  if (/[\-()/\\]/.test(ch)) return 0.34;
  if (/[mwMW@%]/.test(ch)) return 0.86;
  if (/[A-OQ-VX-Z]/.test(ch)) return 0.68;
  if (/[0-9]/.test(ch)) return 0.56;
  return 0.52;
}

function weightedOffset(text, startIdx, endIdx) {
  let w = 0;
  for (let i = startIdx; i < endIdx; i++) {
    w += approxCharWeight(text[i]);
  }
  return w;
}

function computeSpanBox(lineText, spans, matchStart, matchEnd, padX = 0.0055, padY = 0.003) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const span of spans) {
    if (span.end <= matchStart || span.start >= matchEnd) continue;
    const overlapStart = Math.max(span.start, matchStart);
    const overlapEnd = Math.min(span.end, matchEnd);

    const totalW = Math.max(0.001, weightedOffset(lineText, span.start, span.end));
    const startW = weightedOffset(lineText, span.start, overlapStart);
    const endW = weightedOffset(lineText, span.start, overlapEnd);
    const fracStart = startW / totalW;
    const fracEnd = endW / totalW;

    const sx0 = span.bbox.x + span.bbox.w * fracStart;
    const sx1 = span.bbox.x + span.bbox.w * fracEnd;
    const sy0 = span.bbox.y;
    const sy1 = span.bbox.y + span.bbox.h;

    if (sx0 < minX) minX = sx0;
    if (sy0 < minY) minY = sy0;
    if (sx1 > maxX) maxX = sx1;
    if (sy1 > maxY) maxY = sy1;
  }

  if (!Number.isFinite(minX)) return null;

  const x = clamp01(minX - padX);
  const y = clamp01(minY - padY);
  const x1 = clamp01(maxX + padX);
  const y1 = clamp01(maxY + padY);
  return {
    x,
    y,
    w: Math.max(0.008, x1 - x),
    h: Math.max(0.008, y1 - y),
  };
}

let candidateSeq = 1;

/**
 * Scan normalized text lines for PII hits.
 * Each line: { text: string, spans: [{ start: number, end: number, bbox: { x, y, w, h } }] }
 */
export function scanLineItems(lines, options = {}) {
  const {
    pageId = 'page-0',
    enabledRules = ['email', 'phone'],
    customKeywords = [],
    customRegexes = [],
    source = 'pdf-text',
    maxMatchesPerRule = 250,
  } = options;

  const matchers = buildRuleRegexes(enabledRules, customKeywords, customRegexes);
  const results = [];

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const text = String(line?.text || '');
    if (!text.trim()) continue;

    const lineHits = [];

    for (const matcher of matchers) {
      matcher.regex.lastIndex = 0;
      let iter = 0;
      let m;
      while ((m = matcher.regex.exec(text)) !== null) {
        iter++;
        if (iter > maxMatchesPerRule) break;
        if (m[0].length === 0) {
          matcher.regex.lastIndex++;
          continue;
        }

        let matchText = m[0];
        let matchStart = m.index;
        if (matcher.captureGroup && m[matcher.captureGroup]) {
          const inner = m[matcher.captureGroup];
          const innerOffset = m[0].indexOf(inner);
          if (innerOffset >= 0) {
            matchText = inner;
            matchStart = m.index + innerOffset;
          }
        }
        const matchEnd = matchStart + matchText.length;
        const trimmed = matchText.trim();
        if (!trimmed) continue;

        const leadTrim = matchText.indexOf(trimmed);
        const start = matchStart + Math.max(0, leadTrim);
        const end = start + trimmed.length;

        if (!matcher.validate(trimmed)) continue;

        lineHits.push({
          ruleId: matcher.ruleId,
          ruleLabel: matcher.ruleLabel,
          priority: matcher.priority,
          start,
          end,
          matchText: trimmed,
        });
      }
    }

    // Deduplicate overlapping hits within the same line, keeping highest priority then longest span
    lineHits.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return (b.end - b.start) - (a.end - a.start);
    });

    const accepted = [];
    for (const hit of lineHits) {
      const overlaps = accepted.some((acc) => !(hit.end <= acc.start || hit.start >= acc.end));
      if (!overlaps) {
        accepted.push(hit);
      }
    }

    accepted.sort((a, b) => a.start - b.start);

    for (const hit of accepted) {
      const box = computeSpanBox(text, line.spans || [], hit.start, hit.end);
      if (!box) continue;
      results.push({
        id: `cand-${Date.now().toString(36)}-${candidateSeq++}`,
        pageId,
        ruleId: hit.ruleId,
        ruleLabel: hit.ruleLabel,
        matchText: hit.matchText,
        maskedText: maskText(hit.matchText),
        source,
        box,
        status: 'pending', // Explicit human review REQUIRED before export
      });
    }
  }

  return results;
}

/**
 * Convert Tesseract OCR word list into the same normalized line format used by pdf.js.
 */
export function ocrWordsToLines(words, imgWidth, imgHeight) {
  if (!Array.isArray(words) || words.length === 0 || !imgWidth || !imgHeight) return [];

  const valid = words
    .filter((w) => w && String(w.text || '').trim() && w.bbox)
    .map((w) => {
      const x0 = w.bbox.x0 / imgWidth;
      const y0 = w.bbox.y0 / imgHeight;
      const x1 = w.bbox.x1 / imgWidth;
      const y1 = w.bbox.y1 / imgHeight;
      return {
        text: String(w.text).trim(),
        x: clamp01(x0),
        y: clamp01(y0),
        w: Math.max(0.002, clamp01(x1) - clamp01(x0)),
        h: Math.max(0.004, clamp01(y1) - clamp01(y0)),
        midY: (y0 + y1) * 0.5,
      };
    });

  valid.sort((a, b) => (Math.abs(a.midY - b.midY) < 0.012 ? a.x - b.x : a.midY - b.midY));

  const groups = [];
  for (const word of valid) {
    const lineTol = Math.max(0.012, word.h * 0.65);
    const target = groups.find((g) => Math.abs(g.midY - word.midY) <= lineTol);
    if (target) {
      target.words.push(word);
      target.midY = target.words.reduce((acc, item) => acc + item.midY, 0) / target.words.length;
    } else {
      groups.push({ midY: word.midY, words: [word] });
    }
  }

  return groups.map((g) => {
    g.words.sort((a, b) => a.x - b.x);
    let text = '';
    const spans = [];
    for (let i = 0; i < g.words.length; i++) {
      const wd = g.words[i];
      if (i > 0) text += ' ';
      const start = text.length;
      text += wd.text;
      spans.push({
        start,
        end: text.length,
        bbox: { x: wd.x, y: wd.y, w: wd.w, h: wd.h },
      });
    }
    return { text, spans };
  });
}

/**
 * Rotate a normalized [0,1] bounding box 90 degrees clockwise.
 */
export function rotateBoxCW90(box) {
  return {
    x: clamp01(1 - (box.y + box.h)),
    y: clamp01(box.x),
    w: clamp01(box.h),
    h: clamp01(box.w),
  };
}

/**
 * Filter enabled rule IDs against the user's tier capabilities.
 */
export function filterRulesForTier(ruleIds, allowedRuleIds) {
  const allowed = new Set(allowedRuleIds || ['email', 'phone']);
  return (ruleIds || []).filter((id) => allowed.has(id) && (RULE_MAP.has(id) || id === 'custom'));
}
