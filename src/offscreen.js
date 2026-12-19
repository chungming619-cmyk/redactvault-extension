/**
 * RedactVault — MV3 Offscreen Local OCR Engine
 * Runs Tesseract.js v6 strictly locally inside an Offscreen Document.
 * Zero CDN fetches: workerBlobURL=false, explicit chrome-extension:// paths.
 */

import { createWorker } from 'tesseract.js';

let activeWorker = null;
let workerInitPromise = null;
let currentJobId = null;
let currentPageIndex = 0;
const cancelledJobs = new Set();

function emitProgress(status, progress) {
  chrome.runtime.sendMessage({
    target: 'workbench',
    type: 'OCR_PROGRESS',
    jobId: currentJobId,
    pageIndex: currentPageIndex,
    status: String(status || ''),
    progress: typeof progress === 'number' ? progress : 0,
  }).catch(() => {});
}

async function getOrCreateWorker() {
  if (activeWorker) return activeWorker;
  if (workerInitPromise) return workerInitPromise;

  const workerPath = chrome.runtime.getURL('vendor/tesseract/worker.min.js');
  const corePath = chrome.runtime.getURL('vendor/tesseract/');
  const langPath = chrome.runtime.getURL('vendor/tesseract/lang-data');

  workerInitPromise = createWorker('eng', 1, {
    workerBlobURL: false,
    workerPath,
    corePath,
    langPath,
    gzip: true,
    cacheMethod: 'none',
    logger: (msg) => {
      if (msg && msg.status) {
        emitProgress(msg.status, msg.progress);
      }
    },
  });

  try {
    activeWorker = await workerInitPromise;
    return activeWorker;
  } finally {
    workerInitPromise = null;
  }
}

async function terminateWorker() {
  const pending = workerInitPromise;
  const worker = activeWorker;
  activeWorker = null;
  workerInitPromise = null;

  if (worker) {
    await worker.terminate().catch(() => {});
  } else if (pending) {
    try {
      const resolved = await pending;
      await resolved.terminate().catch(() => {});
    } catch {
      // ignore init failure during cancel
    }
  }
}

function extractWordsFromResult(data) {
  const words = [];
  if (Array.isArray(data?.blocks)) {
    for (const block of data.blocks) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) {
          for (const word of line.words || []) {
            if (word && String(word.text || '').trim() && word.bbox) {
              words.push({
                text: String(word.text).trim(),
                confidence: typeof word.confidence === 'number' ? word.confidence : 0,
                bbox: {
                  x0: word.bbox.x0,
                  y0: word.bbox.y0,
                  x1: word.bbox.x1,
                  y1: word.bbox.y1,
                },
              });
            }
          }
        }
      }
    }
  } else if (Array.isArray(data?.words)) {
    for (const word of data.words) {
      if (word && String(word.text || '').trim() && word.bbox) {
        words.push({
          text: String(word.text).trim(),
          confidence: typeof word.confidence === 'number' ? word.confidence : 0,
          bbox: {
            x0: word.bbox.x0,
            y0: word.bbox.y0,
            x1: word.bbox.x1,
            y1: word.bbox.y1,
          },
        });
      }
    }
  }
  return words;
}

async function recognizePage(message) {
  const { jobId, pageIndex, imageDataUrl, imageWidth, imageHeight } = message;
  if (cancelledJobs.has(jobId)) {
    return { ok: false, cancelled: true };
  }

  currentJobId = jobId;
  currentPageIndex = pageIndex;
  emitProgress('initializing local OCR engine', 0.05);

  const worker = await getOrCreateWorker();
  if (cancelledJobs.has(jobId)) {
    await terminateWorker();
    return { ok: false, cancelled: true };
  }

  emitProgress('recognizing text', 0.2);
  const result = await worker.recognize(imageDataUrl, {}, { text: true, blocks: true });
  if (cancelledJobs.has(jobId)) {
    await terminateWorker();
    return { ok: false, cancelled: true };
  }

  const data = result?.data || {};
  const words = extractWordsFromResult(data);
  const text = String(data.text || '').trim();
  const confidence = typeof data.confidence === 'number' ? data.confidence : 0;

  return {
    ok: true,
    jobId,
    pageIndex,
    text,
    confidence,
    words,
    imageWidth,
    imageHeight,
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') {
    return false;
  }

  if (message.type === 'OCR_PING') {
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'OCR_RECOGNIZE_PAGE') {
    recognizePage(message)
      .then((res) => sendResponse(res))
      .catch((err) => {
        if (cancelledJobs.has(message.jobId)) {
          sendResponse({ ok: false, cancelled: true });
          return;
        }
        sendResponse({ ok: false, error: String(err?.message || err) });
      });
    return true;
  }

  if (message.type === 'OCR_CANCEL') {
    if (message.jobId) {
      cancelledJobs.add(message.jobId);
      if (cancelledJobs.size > 50) {
        const first = cancelledJobs.values().next().value;
        cancelledJobs.delete(first);
      }
    }
    terminateWorker()
      .then(() => sendResponse({ ok: true, cancelled: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === 'OCR_TERMINATE') {
    terminateWorker()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  return false;
});
