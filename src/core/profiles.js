/**
 * RedactVault — Local Preferences & Redaction Profiles Store
 * Uses chrome.storage.local (zero cloud sync, zero external requests).
 */

const SETTINGS_KEY = 'redactvault_settings_v1';
const PROFILES_KEY = 'redactvault_profiles_v1';

const DEFAULT_SETTINGS = {
  theme: 'light',
  dpi: 200,
  stripMetadata: true,
  flattenAll: false,
  burnColor: '#000000',
  burnLabel: '',
};

const mem = new Map();

function hasStorage() {
  return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
}

async function getRaw(key) {
  if (hasStorage()) {
    const out = await chrome.storage.local.get(key);
    return out[key] ?? null;
  }
  return mem.get(key) ?? null;
}

async function setRaw(key, value) {
  if (hasStorage()) {
    await chrome.storage.local.set({ [key]: value });
    return;
  }
  mem.set(key, value);
}

export async function loadSettings() {
  const stored = await getRaw(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(stored || {}) };
}

export async function saveSettings(patch) {
  const current = await loadSettings();
  const next = { ...current, ...(patch || {}) };
  await setRaw(SETTINGS_KEY, next);
  return next;
}

export async function loadProfiles() {
  const stored = await getRaw(PROFILES_KEY);
  return Array.isArray(stored) ? stored : [];
}

export async function saveProfile(profile) {
  const profiles = await loadProfiles();
  const clean = {
    id: profile.id || `prof-${Date.now().toString(36)}`,
    name: String(profile.name || 'Untitled Profile').trim().slice(0, 60),
    enabledRules: Array.isArray(profile.enabledRules) ? profile.enabledRules : ['email', 'phone'],
    customKeywords: Array.isArray(profile.customKeywords) ? profile.customKeywords : [],
    customRegexes: Array.isArray(profile.customRegexes) ? profile.customRegexes : [],
    updatedAt: new Date().toISOString(),
  };
  const idx = profiles.findIndex((p) => p.id === clean.id || p.name.toLowerCase() === clean.name.toLowerCase());
  if (idx >= 0) {
    profiles[idx] = clean;
  } else {
    profiles.push(clean);
  }
  await setRaw(PROFILES_KEY, profiles);
  return profiles;
}

export async function deleteProfile(profileId) {
  const profiles = await loadProfiles();
  const next = profiles.filter((p) => p.id !== profileId);
  await setRaw(PROFILES_KEY, next);
  return next;
}
