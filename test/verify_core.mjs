/**
 * Unit tests for RedactVault core modules (PII rules, Luhn, Mod-97 IBAN, SSN, rotation, Polar.sh licensing contract).
 */
import assert from 'node:assert/strict';
import {
  luhnCheck,
  ibanMod97Check,
  isValidSsn,
  isValidIpv4,
  scanLineItems,
  ocrWordsToLines,
  rotateBoxCW90,
  validateCustomRegex,
} from '../src/core/pii-scanner.js';
import {
  validateLicenseKey,
  activateLicenseKey,
  unlockWithLicenseKey,
  deactivateLicenseKey,
  getLicenseState,
  getTierCapabilities,
} from '../src/core/licensing.js';

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  PASS: ${name}`);
  passed++;
}

async function main() {
  console.log('=== RedactVault Core Unit Tests ===');

  await test('Luhn credit card validation (positive & negative)', () => {
    assert.equal(luhnCheck('4111-1111-1111-1111'), true);
    assert.equal(luhnCheck('4111111111111112'), false);
    assert.equal(luhnCheck('1111111111111111'), false);
    assert.equal(luhnCheck('12345'), false);
  });

  await test('IBAN ISO 13616 Mod-97 validation (positive & negative)', () => {
    assert.equal(ibanMod97Check('GB82 WEST 1234 5698 7654 32'), true);
    assert.equal(ibanMod97Check('DE89 3704 0044 0532 0130 00'), true);
    assert.equal(ibanMod97Check('GB82 WEST 1234 5698 7654 33'), false);
    assert.equal(ibanMod97Check('GB82 WEST 1234'), false);
  });

  await test('US SSN & IPv4 validation', () => {
    assert.equal(isValidSsn('123-45-6789'), true);
    assert.equal(isValidSsn('000-45-6789'), false);
    assert.equal(isValidSsn('666-45-6789'), false);
    assert.equal(isValidSsn('900-45-6789'), false);
    assert.equal(isValidSsn('123-00-6789'), false);
    assert.equal(isValidIpv4('192.168.1.42'), true);
    assert.equal(isValidIpv4('256.1.1.1'), false);
  });

  await test('Free vs Pro PII line scanning and mandatory pending review state', () => {
    const lineText = 'Email: alice.morgan@example.com Phone: +1 (555) 234-8891 Card: 4111-1111-1111-1111 SSN: 123-45-6789 IBAN: GB82 WEST 1234 5698 7654 32 Tag: PROJECT-OBSIDIAN';
    const lines = [{
      text: lineText,
      spans: [{ start: 0, end: lineText.length, bbox: { x: 0.05, y: 0.2, w: 0.9, h: 0.02 } }],
    }];

    const freeHits = scanLineItems(lines, { pageId: 'p1', enabledRules: ['email', 'phone'] });
    assert.equal(freeHits.some((h) => h.ruleId === 'email' && h.matchText === 'alice.morgan@example.com'), true);
    assert.equal(freeHits.some((h) => h.ruleId === 'phone'), true);
    assert.equal(freeHits.some((h) => h.ruleId === 'credit_card'), false);
    assert.equal(freeHits.every((h) => h.status === 'pending'), true);

    const proHits = scanLineItems(lines, {
      pageId: 'p1',
      enabledRules: ['email', 'phone', 'credit_card', 'ssn', 'iban', 'national_id'],
      customKeywords: ['PROJECT-OBSIDIAN'],
      customRegexes: ['OBSIDIAN'],
    });
    assert.equal(proHits.some((h) => h.ruleId === 'credit_card' && h.matchText === '4111-1111-1111-1111'), true);
    assert.equal(proHits.some((h) => h.ruleId === 'ssn' && h.matchText === '123-45-6789'), true);
    assert.equal(proHits.some((h) => h.ruleId === 'iban' && h.matchText === 'GB82 WEST 1234 5698 7654 32'), true);
    assert.equal(proHits.some((h) => h.ruleId === 'custom' && h.matchText === 'PROJECT-OBSIDIAN'), true);
    assert.equal(proHits.every((h) => h.status === 'pending'), true);
  });

  await test('OCR word-to-line unification feeds PII scanner cleanly', () => {
    const words = [
      { text: 'EMAIL:', bbox: { x0: 100, y0: 400, x1: 220, y1: 440 } },
      { text: 'legal-ops@example.com', bbox: { x0: 240, y0: 400, x1: 680, y1: 440 } },
      { text: 'PHONE:', bbox: { x0: 100, y0: 480, x1: 220, y1: 520 } },
      { text: '555-019-2834', bbox: { x0: 240, y0: 480, x1: 520, y1: 520 } },
    ];
    const lines = ocrWordsToLines(words, 1240, 1600);
    assert.equal(lines.length, 2);
    const hits = scanLineItems(lines, { pageId: 'ocr-1', enabledRules: ['email', 'phone'], source: 'ocr' });
    assert.equal(hits.length, 2);
    assert.equal(hits[0].matchText, 'legal-ops@example.com');
    assert.equal(hits[1].matchText, '555-019-2834');
    assert.equal(hits[0].source, 'ocr');
    assert.ok(hits[0].box.x > 0.15 && hits[0].box.x < 0.25);
  });

  await test('rotateBoxCW90 transforms coordinates accurately across 4 rotations', () => {
    const orig = { x: 0.1, y: 0.2, w: 0.3, h: 0.1 };
    const r90 = rotateBoxCW90(orig);
    assert.ok(Math.abs(r90.x - 0.7) < 1e-6);
    assert.ok(Math.abs(r90.y - 0.1) < 1e-6);
    assert.ok(Math.abs(r90.w - 0.1) < 1e-6);
    assert.ok(Math.abs(r90.h - 0.3) < 1e-6);
    const r360 = rotateBoxCW90(rotateBoxCW90(rotateBoxCW90(r90)));
    assert.ok(Math.abs(r360.x - orig.x) < 1e-6);
    assert.ok(Math.abs(r360.y - orig.y) < 1e-6);
  });

  await test('validateCustomRegex accepts valid and rejects broken patterns', () => {
    assert.equal(validateCustomRegex('CASE-\\d{4}').valid, true);
    assert.equal(validateCustomRegex('[unclosed').valid, false);
    assert.equal(validateCustomRegex('').valid, false);
  });

  await test('Polar.sh licensing validate/activate/deactivate contract', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      if (url.endsWith('/validate')) {
        return {
          ok: true,
          json: async () => ({
            id: 'lic-1',
            status: 'granted',
            display_key: 'RV-TEST-••••-9999',
            organization_id: 'org-test',
            limit_activations: 3,
            expires_at: null,
            activation: null,
          }),
        };
      }
      if (url.endsWith('/activate')) {
        return {
          ok: true,
          json: async () => ({
            id: 'act-1',
            license_key_id: 'lic-1',
            license_key: { status: 'granted', expires_at: null },
          }),
        };
      }
      if (url.endsWith('/deactivate')) {
        return { ok: true, json: async () => ({}) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const freeState = await getLicenseState();
    assert.equal(freeState.tier, 'free');
    assert.equal(getTierCapabilities(freeState).maxPagesPerPdf, 3);

    const val = await validateLicenseKey('RV-TEST-1234-9999', null, mockFetch);
    assert.equal(val.ok, true);
    const act = await activateLicenseKey('RV-TEST-1234-9999', 'Unit Test', mockFetch);
    assert.equal(act.activationId, 'act-1');

    const unlocked = await unlockWithLicenseKey('RV-TEST-1234-9999', mockFetch);
    assert.equal(unlocked.ok, true);
    const proState = await getLicenseState();
    assert.equal(proState.active, true);
    assert.equal(proState.tier, 'pro');
    assert.equal(getTierCapabilities(proState).maxPagesPerPdf, Infinity);
    assert.equal(getTierCapabilities(proState).allowOcr, true);

    await deactivateLicenseKey(mockFetch);
    const resetState = await getLicenseState();
    assert.equal(resetState.tier, 'free');
    assert.ok(calls.some((c) => c.url.endsWith('/validate')));
    assert.ok(calls.some((c) => c.url.endsWith('/activate')));
    assert.ok(calls.some((c) => c.url.endsWith('/deactivate')));
  });

  console.log(`\nALL ${passed} UNIT TESTS PASSED.`);
}

main().catch((err) => {
  console.error('UNIT TEST FAILED:', err);
  process.exit(1);
});
