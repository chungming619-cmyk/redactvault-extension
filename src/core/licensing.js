/**
 * RedactVault — Zero-Backend Polar.sh Licensing & Tier Gating
 *
 * Uses Polar.sh's public Customer Portal License Key API (no secret tokens required).
 * Docs:
 *   POST https://api.polar.sh/v1/customer-portal/license-keys/validate
 *   POST https://api.polar.sh/v1/customer-portal/license-keys/activate
 *   POST https://api.polar.sh/v1/customer-portal/license-keys/deactivate
 */

export const POLAR_CONFIG = {
  API_BASE: 'https://api.polar.sh/v1/customer-portal/license-keys',
  // Replace with your Polar.sh Organization UUID before publishing to the Chrome Web Store.
  POLAR_ORG_ID: '00000000-0000-4000-8000-000000000000',
  // Replace with your live Polar.sh Checkout URL before publishing.
  CHECKOUT_URL: 'https://polar.sh/redactvault',
  PRICE_DISPLAY: '$39 one-time',
  OFFLINE_GRACE_DAYS: 30,
  STORAGE_KEY: 'redactvault_license_v1',
};

export const FREE_LIMITS = {
  tier: 'free',
  maxPagesPerPdf: 3,
  maxFiles: 1,
  allowedDpis: [150, 200],
  allowedPiiRules: ['email', 'phone'],
  allowOcr: false,
  allowCustomRules: false,
  allowProfiles: false,
};

export const PRO_LIMITS = {
  tier: 'pro',
  maxPagesPerPdf: Infinity,
  maxFiles: Infinity,
  allowedDpis: [150, 200, 300],
  allowedPiiRules: ['email', 'phone', 'credit_card', 'ssn', 'national_id', 'iban', 'ipv4', 'custom'],
  allowOcr: true,
  allowCustomRules: true,
  allowProfiles: true,
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function hasChromeStorage() {
  return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
}

const memoryFallback = new Map();

async function storageGet(key) {
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(key);
    return res[key] ?? null;
  }
  return memoryFallback.get(key) ?? null;
}

async function storageSet(key, value) {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [key]: value });
    return;
  }
  memoryFallback.set(key, value);
}

async function storageRemove(key) {
  if (hasChromeStorage()) {
    await chrome.storage.local.remove(key);
    return;
  }
  memoryFallback.delete(key);
}

function isPlaceholderOrgId() {
  return !POLAR_CONFIG.POLAR_ORG_ID || POLAR_CONFIG.POLAR_ORG_ID === '00000000-0000-4000-8000-000000000000';
}

function isExpiredIso(expiresAt) {
  if (!expiresAt) return false;
  const ts = Date.parse(expiresAt);
  if (Number.isNaN(ts)) return false;
  return Date.now() > ts;
}

function isWithinOfflineGrace(lastValidatedAt) {
  if (!lastValidatedAt) return false;
  const ts = Date.parse(lastValidatedAt);
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= POLAR_CONFIG.OFFLINE_GRACE_DAYS * MS_PER_DAY;
}

async function parseErrorResponse(res) {
  try {
    const body = await res.json();
    if (typeof body?.detail === 'string') return body.detail;
    if (Array.isArray(body?.detail) && body.detail[0]?.msg) return body.detail[0].msg;
    if (typeof body?.error === 'string') return body.error;
  } catch {
    // ignore JSON parse error
  }
  return `Polar API responded with HTTP ${res.status}`;
}

export async function validateLicenseKey(key, activationId = null, fetchImpl = fetch) {
  const trimmed = String(key || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a valid license key.' };
  }

  const payload = {
    key: trimmed,
    organization_id: POLAR_CONFIG.POLAR_ORG_ID,
  };
  if (activationId) {
    payload.activation_id = activationId;
  }

  const res = await fetchImpl(`${POLAR_CONFIG.API_BASE}/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: await parseErrorResponse(res) };
  }

  const data = await res.json();
  if (data.status !== 'granted') {
    return { ok: false, error: `License status is "${data.status || 'invalid'}".`, data };
  }
  if (isExpiredIso(data.expires_at)) {
    return { ok: false, error: 'This license key has expired.', data };
  }
  return { ok: true, data };
}

export async function activateLicenseKey(key, label = 'RedactVault Chrome Extension', fetchImpl = fetch) {
  const trimmed = String(key || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a valid license key.' };
  }

  const res = await fetchImpl(`${POLAR_CONFIG.API_BASE}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      key: trimmed,
      organization_id: POLAR_CONFIG.POLAR_ORG_ID,
      label,
    }),
  });

  if (!res.ok) {
    return { ok: false, status: res.status, error: await parseErrorResponse(res) };
  }

  const data = await res.json();
  const keyObj = data.license_key || data;
  if (keyObj.status && keyObj.status !== 'granted') {
    return { ok: false, error: `License status is "${keyObj.status}".`, data };
  }
  if (isExpiredIso(keyObj.expires_at)) {
    return { ok: false, error: 'This license key has expired.', data };
  }

  return {
    ok: true,
    activationId: data.id || null,
    data,
    keyObj,
  };
}

export async function deactivateLicenseKey(fetchImpl = fetch) {
  const stored = await storageGet(POLAR_CONFIG.STORAGE_KEY);
  let remoteError = null;

  if (stored?.key && stored?.activationId) {
    try {
      const res = await fetchImpl(`${POLAR_CONFIG.API_BASE}/deactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: stored.key,
          organization_id: POLAR_CONFIG.POLAR_ORG_ID,
          activation_id: stored.activationId,
        }),
      });
      if (!res.ok) {
        remoteError = await parseErrorResponse(res);
      }
    } catch (err) {
      remoteError = String(err?.message || err);
    }
  }

  await storageRemove(POLAR_CONFIG.STORAGE_KEY);
  return { ok: true, remoteError };
}

export async function unlockWithLicenseKey(key, fetchImpl = fetch) {
  const trimmed = String(key || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter your license key.' };
  }

  let validation;
  try {
    validation = await validateLicenseKey(trimmed, null, fetchImpl);
  } catch (err) {
    return {
      ok: false,
      error: `Could not reach api.polar.sh (${String(err?.message || err)}). Check your internet connection or try again later.`,
    };
  }

  if (!validation.ok) {
    if (isPlaceholderOrgId()) {
      return {
        ok: false,
        error: `${validation.error} (Note: POLAR_ORG_ID in src/core/licensing.js is still set to the placeholder UUID.)`,
      };
    }
    return validation;
  }

  const keyData = validation.data;
  let activationId = keyData.activation?.id || null;

  // Reserve a device activation slot if this license benefit uses device activations.
  if (keyData.limit_activations !== null && keyData.limit_activations !== undefined && !activationId) {
    try {
      const act = await activateLicenseKey(trimmed, 'RedactVault Chrome Extension', fetchImpl);
      if (!act.ok) {
        return act;
      }
      activationId = act.activationId;
    } catch (err) {
      return {
        ok: false,
        error: `Activation failed (${String(err?.message || err)}).`,
      };
    }
  }

  const record = {
    key: trimmed,
    displayKey: keyData.display_key || `${trimmed.slice(0, 8)}…${trimmed.slice(-4)}`,
    activationId,
    status: 'granted',
    organizationId: keyData.organization_id || POLAR_CONFIG.POLAR_ORG_ID,
    expiresAt: keyData.expires_at || null,
    limitActivations: keyData.limit_activations ?? null,
    lastValidatedAt: new Date().toISOString(),
  };

  await storageSet(POLAR_CONFIG.STORAGE_KEY, record);
  return { ok: true, state: { ...record, active: true, tier: 'pro' } };
}

export async function revalidateStoredLicense(fetchImpl = fetch) {
  const stored = await storageGet(POLAR_CONFIG.STORAGE_KEY);
  if (!stored?.key) {
    return { ok: false, error: 'No stored license key found.' };
  }

  try {
    const res = await validateLicenseKey(stored.key, stored.activationId || null, fetchImpl);
    if (!res.ok) {
      // Only revoke local access on explicit server rejection (not network failures)
      if (res.status === 400 || res.status === 404 || res.status === 422 || res.data?.status === 'revoked' || res.data?.status === 'disabled') {
        await storageRemove(POLAR_CONFIG.STORAGE_KEY);
      }
      return res;
    }
    const updated = {
      ...stored,
      displayKey: res.data.display_key || stored.displayKey,
      expiresAt: res.data.expires_at || stored.expiresAt || null,
      status: 'granted',
      lastValidatedAt: new Date().toISOString(),
    };
    await storageSet(POLAR_CONFIG.STORAGE_KEY, updated);
    return { ok: true, state: { ...updated, active: true, tier: 'pro' } };
  } catch (err) {
    return {
      ok: false,
      offline: true,
      error: `Offline: could not re-validate right now (${String(err?.message || err)}).`,
    };
  }
}

export async function getLicenseState() {
  // Build-time gated DEV toggle: dead-code-eliminated in production builds (REDACTVAULT_DEV != 1).
  if (typeof __REDACTVAULT_DEV_BUILD__ !== 'undefined' && __REDACTVAULT_DEV_BUILD__) {
    const devFlag = await storageGet('redactvault_dev_pro');
    const winFlag = typeof globalThis !== 'undefined' && globalThis.__REDACTVAULT_DEV_LICENSE__ === 'pro';
    if (devFlag === true || winFlag) {
      return {
        active: true,
        tier: 'pro',
        devOverride: true,
        displayKey: 'DEV-LOCAL-PRO',
        status: 'granted',
        expiresAt: null,
        lastValidatedAt: new Date().toISOString(),
      };
    }
  }

  const stored = await storageGet(POLAR_CONFIG.STORAGE_KEY);
  if (!stored || stored.status !== 'granted') {
    return { active: false, tier: 'free', displayKey: null, status: 'free' };
  }

  if (isExpiredIso(stored.expiresAt)) {
    return {
      active: false,
      tier: 'free',
      displayKey: stored.displayKey || null,
      status: 'expired',
      expiresAt: stored.expiresAt,
    };
  }

  if (!isWithinOfflineGrace(stored.lastValidatedAt)) {
    return {
      active: false,
      tier: 'free',
      displayKey: stored.displayKey || null,
      status: 'grace_expired',
      lastValidatedAt: stored.lastValidatedAt,
    };
  }

  return {
    active: true,
    tier: 'pro',
    displayKey: stored.displayKey || '••••',
    activationId: stored.activationId || null,
    status: 'granted',
    expiresAt: stored.expiresAt || null,
    lastValidatedAt: stored.lastValidatedAt,
    graceEndsAt: new Date(Date.parse(stored.lastValidatedAt) + POLAR_CONFIG.OFFLINE_GRACE_DAYS * MS_PER_DAY).toISOString(),
  };
}

export function getTierCapabilities(licenseState) {
  return licenseState?.active && licenseState?.tier === 'pro' ? PRO_LIMITS : FREE_LIMITS;
}
