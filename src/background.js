/**
 * RedactVault — MV3 Background Service Worker
 * Minimal responsibilities:
 *   1. Open (or focus existing) full-tab workbench.html on toolbar icon click.
 *   2. Manage lifecycle of the single offscreen.html document for local Tesseract.js WASM OCR.
 * Note: Uses ONLY "offscreen" and "storage" permissions (zero "tabs", zero host permissions).
 */

const WORKBENCH_URL = chrome.runtime.getURL('workbench.html');
const OFFSCREEN_URL = chrome.runtime.getURL('offscreen.html');

let creatingOffscreenPromise = null;

async function openOrFocusWorkbench() {
  try {
    if (typeof chrome.runtime.getContexts === 'function') {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['TAB'],
        documentUrls: [WORKBENCH_URL],
      });
      const existing = contexts.find((ctx) => typeof ctx.tabId === 'number' && ctx.tabId >= 0);
      if (existing) {
        await chrome.tabs.update(existing.tabId, { active: true });
        if (typeof existing.windowId === 'number' && existing.windowId >= 0) {
          await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
        }
        return;
      }
    }
  } catch {
    // Fall back to opening a new workbench tab.
  }

  await chrome.tabs.create({ url: WORKBENCH_URL });
}

async function hasOffscreenDocument() {
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [OFFSCREEN_URL],
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    return { ok: true, created: false };
  }

  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return { ok: true, created: false };
  }

  creatingOffscreenPromise = chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.WORKERS],
    justification:
      'Run 100% local Tesseract.js WASM OCR Web Workers for scanned PDF pages without network access.',
  });

  try {
    await creatingOffscreenPromise;
    return { ok: true, created: true };
  } catch (err) {
    // Chrome may throw if an offscreen document already exists from a concurrent call.
    if (err && String(err.message || err).includes('Only a single offscreen')) {
      return { ok: true, created: false };
    }
    throw err;
  } finally {
    creatingOffscreenPromise = null;
  }
}

async function closeOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    await chrome.offscreen.closeDocument();
    return { ok: true, closed: true };
  }
  return { ok: true, closed: false };
}

chrome.action.onClicked.addListener(() => {
  openOrFocusWorkbench().catch((err) => {
    console.error('[RedactVault] Failed to open workbench:', err);
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'background') {
    return false;
  }

  if (message.type === 'ENSURE_OFFSCREEN_OCR') {
    ensureOffscreenDocument()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'CLOSE_OFFSCREEN_OCR') {
    closeOffscreenDocument()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  return false;
});
