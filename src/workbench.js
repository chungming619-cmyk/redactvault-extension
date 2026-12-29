/**
 * RedactVault — Full-Tab Workbench Controller
 * 100% client-side PDF redaction (pixel-burn), local PII scan, offscreen OCR, merge, and verification.
 */

import {
  POLAR_CONFIG,
  getLicenseState,
  getTierCapabilities,
  unlockWithLicenseKey,
  revalidateStoredLicense,
  deactivateLicenseKey,
} from './core/licensing.js';
import {
  PII_RULES,
  scanLineItems,
  ocrWordsToLines,
  validateCustomRegex,
  rotateBoxCW90,
  filterRulesForTier,
} from './core/pii-scanner.js';
import {
  loadPdfDocument,
  extractPageLines,
  extractTextIntersectingBoxes,
  renderPageToCanvas,
  importImageAsPageData,
  renderImageBytesToCanvas,
  exportRedactedPdf,
  buildSampleContractPdfBytes,
} from './core/pdf-engine.js';
import { verifyRedactedPdf } from './core/verifier.js';
import {
  loadSettings,
  saveSettings,
  loadProfiles,
  saveProfile,
  deleteProfile,
} from './core/profiles.js';

// Application State
const state = {
  files: new Map(), // fileId -> { id, name, type, rawBytes?, pdfDoc?, pageCount }
  pages: [], // ordered array of PageModel
  activePageIndex: -1,
  toolMode: 'draw', // 'draw' | 'select'
  previewMode: 'burned', // 'burned' | 'translucent'
  zoom: 1.0,
  selectedBoxId: null,
  selectedBoxSource: null, // 'manual' | 'candidate'
  enabledRules: new Set(PII_RULES.filter((r) => r.defaultEnabled).map((r) => r.id)),
  settings: { theme: 'light', dpi: 200, stripMetadata: true, flattenAll: false, burnColor: '#000000', burnLabel: '' },
  profiles: [],
  license: { active: false, tier: 'free', status: 'free' },
  caps: getTierCapabilities(null),
  history: [],
  redoStack: [],
  ocrJobId: null,
  ocrCancelRequested: false,
  lastVerifyResult: null,
  dragPageIndex: null,
  renderToken: 0,
};

let seqId = 1;
const nextId = (prefix) => `${prefix}-${Date.now().toString(36)}-${seqId++}`;

// DOM helper
const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, text = null) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = text;
  return node;
}

let toastTimer = null;
function showToast(msg, kind = 'info', duration = 3200) {
  const toast = $('toast');
  toast.textContent = msg;
  toast.className = `toast ${kind === 'error' ? 'error' : kind === 'success' ? 'success' : ''}`;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, duration);
}

// Snapshot undo/redo for box mutations on pages
function snapshotBoxes() {
  return state.pages.map((p) => ({
    id: p.id,
    manualBoxes: p.manualBoxes.map((b) => ({ ...b })),
    candidates: p.candidates.map((c) => ({ ...c, box: { ...c.box } })),
  }));
}

function pushUndo() {
  state.history.push(snapshotBoxes());
  if (state.history.length > 40) state.history.shift();
  state.redoStack = [];
  updateHistoryButtons();
}

function restoreSnapshot(snap) {
  const byId = new Map(snap.map((s) => [s.id, s]));
  for (const p of state.pages) {
    const saved = byId.get(p.id);
    if (!saved) continue;
    p.manualBoxes = saved.manualBoxes.map((b) => ({ ...b }));
    p.candidates = saved.candidates.map((c) => ({ ...c, box: { ...c.box } }));
  }
  state.selectedBoxId = null;
  state.selectedBoxSource = null;
  updateHistoryButtons();
  refreshAllViews();
}

function undo() {
  if (state.history.length === 0) return;
  state.redoStack.push(snapshotBoxes());
  restoreSnapshot(state.history.pop());
}

function redo() {
  if (state.redoStack.length === 0) return;
  state.history.push(snapshotBoxes());
  restoreSnapshot(state.redoStack.pop());
}

function updateHistoryButtons() {
  $('btn-undo').disabled = state.history.length === 0;
  $('btn-redo').disabled = state.redoStack.length === 0;
}

function getActivePage() {
  if (state.activePageIndex < 0 || state.activePageIndex >= state.pages.length) return null;
  return state.pages[state.activePageIndex];
}

function getAllCandidates() {
  const list = [];
  for (let i = 0; i < state.pages.length; i++) {
    const p = state.pages[i];
    for (const c of p.candidates) {
      list.push({ pageIndex: i, page: p, cand: c });
    }
  }
  return list;
}

function getPendingCount() {
  let count = 0;
  for (const p of state.pages) {
    for (const c of p.candidates) {
      if (c.status === 'pending') count++;
    }
  }
  return count;
}

function getApprovedCountForPage(page) {
  return page.manualBoxes.length + page.candidates.filter((c) => c.status === 'approved').length;
}

function getApprovedBoxesForPage(page) {
  const manual = page.manualBoxes.map((b) => ({ ...b }));
  const approvedCands = page.candidates
    .filter((c) => c.status === 'approved')
    .map((c) => ({
      ...c.box,
      fillColor: state.settings.burnColor || '#000000',
      label: state.settings.burnLabel || '',
      candText: c.matchText,
    }));
  return [...manual, ...approvedCands];
}

// Theme & Tier UI
function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  $('theme-icon').textContent = next === 'dark' ? '☀' : '☾';
  state.settings.theme = next;
}

async function refreshLicenseState() {
  state.license = await getLicenseState();
  state.caps = getTierCapabilities(state.license);
  updateTierUI();
  renderRulesList();
  updateExportSummary();
  updateOcrTabUI();
}

function updateTierUI() {
  const tierBtn = $('btn-tier');
  const isPro = state.caps.tier === 'pro';
  if (isPro) {
    tierBtn.textContent = state.license.devOverride ? 'Pro (Dev)' : 'Pro Active';
    tierBtn.classList.add('pro-active');
  } else {
    tierBtn.textContent = 'Free Tier · Upgrade';
    tierBtn.classList.remove('pro-active');
  }

  $('rules-tier-note').textContent = isPro ? 'Pro: All Rules Unlocked' : 'Free: Email & Phone';
  $('custom-pro-tag').hidden = isPro;
  $('ocr-pro-tag').hidden = isPro;

  const kw = $('custom-keywords');
  const rx = $('custom-regex');
  kw.disabled = !isPro;
  rx.disabled = !isPro;
  $('btn-save-profile').disabled = !isPro;
  $('btn-del-profile').disabled = !isPro;
  $('profile-select').disabled = !isPro;

  const dpiSel = $('export-dpi');
  const opt300 = dpiSel.querySelector('option[value="300"]');
  if (opt300) {
    opt300.textContent = isPro ? '300 DPI — Archival Print' : '300 DPI — Archival Print (Pro)';
  }
  if (!isPro && Number(dpiSel.value) > 200) {
    dpiSel.value = '200';
    state.settings.dpi = 200;
  }

  // Modal sync
  $('link-polar-checkout').setAttribute('href', POLAR_CONFIG.CHECKOUT_URL);
  if (isPro && !state.license.devOverride) {
    $('license-active-panel').hidden = false;
    $('license-activate-panel').hidden = true;
    $('license-display-key').textContent = state.license.displayKey || 'PRO';
    const grace = state.license.graceEndsAt ? state.license.graceEndsAt.slice(0, 10) : 'n/a';
    $('license-meta-info').textContent = `Offline grace valid through ${grace}. Validated with Polar.sh.`;
  } else {
    $('license-active-panel').hidden = true;
    $('license-activate-panel').hidden = false;
  }
}

function openLicenseModal(reason = '', headline = '') {
  const titleEl = $('modal-license-title');
  if (titleEl) {
    titleEl.textContent = headline || 'RedactVault Pro — One-Time License';
  }
  const reasonEl = $('license-limit-reason');
  if (reason) {
    reasonEl.textContent = reason;
    reasonEl.hidden = false;
  } else {
    reasonEl.hidden = true;
  }
  $('license-feedback').hidden = true;
  $('modal-license').hidden = false;
}

function closeModal(id) {
  const node = $(id);
  if (node) node.hidden = true;
}

// File Loading
async function handleFiles(fileList) {
  const files = [...(fileList || [])].filter(Boolean);
  if (files.length === 0) return;

  // Enforce Free single-file policy when adding/merging multiple files
  const existingFileCount = state.files.size;
  if (!state.caps.allowProfiles && (existingFileCount > 0 || files.length > 1)) {
    openLicenseModal(
      'Free tier supports single-file processing. Upgrade to RedactVault Pro ($8 Early Bird one-time (reg. $19)) for multi-PDF merge and batch workflows.',
      'Unlock bulk multi-PDF merge + batch workflows'
    );
    return;
  }

  let addedPages = 0;
  for (const file of files) {
    const ext = file.name.toLowerCase().split('.').pop();
    const isPdf = file.type === 'application/pdf' || ext === 'pdf';
    const isImg = /^image\/(png|jpeg|webp)$/.test(file.type) || ['png', 'jpg', 'jpeg', 'webp'].includes(ext);

    if (!isPdf && !isImg) {
      showToast(`Unsupported file type: ${file.name}`, 'error');
      continue;
    }

    try {
      if (isPdf) {
        const buf = await file.arrayBuffer();
        const rawBytes = new Uint8Array(buf);
        const pdfDoc = await loadPdfDocument(rawBytes);
        const fileId = nextId('file');
        state.files.set(fileId, {
          id: fileId,
          name: file.name,
          type: 'pdf',
          rawBytes,
          pdfDoc,
          pageCount: pdfDoc.numPages,
        });

        for (let p = 0; p < pdfDoc.numPages; p++) {
          const pdfPage = await pdfDoc.getPage(p + 1);
          const vp = pdfPage.getViewport({ scale: 1 });
          state.pages.push({
            id: nextId('page'),
            fileId,
            fileName: file.name,
            sourceType: 'pdf',
            sourcePageIndex: p,
            rotation: 0,
            widthPt: vp.width,
            heightPt: vp.height,
            linesCache: null,
            hasTextLayer: null,
            ocrText: '',
            ocrConfidence: 0,
            ocrWords: [],
            ocrImgWidth: 0,
            ocrImgHeight: 0,
            manualBoxes: [],
            candidates: [],
          });
          addedPages++;
        }
      } else {
        const imgData = await importImageAsPageData(file);
        const fileId = nextId('file');
        state.files.set(fileId, {
          id: fileId,
          name: file.name,
          type: 'image',
          pageCount: 1,
        });
        state.pages.push({
          id: nextId('page'),
          fileId,
          fileName: file.name,
          sourceType: 'image',
          sourcePageIndex: 0,
          imageBytes: imgData.pngBytes,
          pixelWidth: imgData.pixelWidth,
          pixelHeight: imgData.pixelHeight,
          rotation: 0,
          widthPt: imgData.widthPt,
          heightPt: imgData.heightPt,
          linesCache: [],
          hasTextLayer: false,
          ocrText: '',
          ocrConfidence: 0,
          ocrWords: [],
          ocrImgWidth: 0,
          ocrImgHeight: 0,
          manualBoxes: [],
          candidates: [],
        });
        addedPages++;
      }
    } catch (err) {
      showToast(`Failed to load ${file.name}: ${String(err?.message || err)}`, 'error', 5000);
    }
  }

  if (addedPages > 0) {
    if (state.activePageIndex < 0) state.activePageIndex = 0;
    const baseName = [...state.files.values()][0]?.name?.replace(/\.[^.]+$/, '') || 'document';
    $('export-filename').value = state.files.size > 1
      ? `${baseName}-merged-redacted.pdf`
      : `${baseName}-redacted.pdf`;
    state.lastVerifyResult = null;
    $('verify-card').hidden = true;
    showToast(`Loaded ${addedPages} page${addedPages === 1 ? '' : 's'} locally.`, 'success');
    refreshAllViews();
    await renderThumbnails();
    await renderActivePage();
  }
}

function clearAllDocuments() {
  if (state.ocrJobId) {
    cancelOcr();
  }
  for (const entry of state.files.values()) {
    entry.pdfDoc?.destroy?.();
  }
  state.files.clear();
  state.pages = [];
  state.activePageIndex = -1;
  state.selectedBoxId = null;
  state.selectedBoxSource = null;
  state.history = [];
  state.redoStack = [];
  state.lastVerifyResult = null;
  $('verify-card').hidden = true;
  $('ocr-output-text').value = '';
  $('ocr-conf-badge').hidden = true;
  updateHistoryButtons();
  refreshAllViews();
}

// Rendering: Summary, Rail, Active Page, Overlays
function refreshAllViews() {
  const hasPages = state.pages.length > 0;
  $('btn-clear-all').disabled = !hasPages;
  $('btn-run-scan').disabled = !hasPages;
  $('btn-export-pdf').disabled = !hasPages;
  $('btn-run-ocr').disabled = !hasPages;
  $('page-count-badge').textContent = String(state.pages.length);

  if (!hasPages) {
    $('doc-summary').textContent = 'No files loaded';
    $('dropzone-empty').hidden = false;
    $('page-stage-wrap').hidden = true;
    $('thumbnail-list').replaceChildren(
      el('div', { className: 'rail-empty' }, 'Drop PDFs or images anywhere to inspect, reorder, rotate, merge, and redact pages.')
    );
  } else {
    const fileLabel = state.files.size === 1
      ? [...state.files.values()][0].name
      : `${state.files.size} files merged`;
    $('doc-summary').textContent = `${fileLabel} · ${state.pages.length} page${state.pages.length === 1 ? '' : 's'}`;
    $('dropzone-empty').hidden = true;
    $('page-stage-wrap').hidden = false;
  }

  renderReviewQueue();
  renderOverlays();
  updateThumbBadges();
  updateOcrTabUI();
  updateExportSummary();
  updateDeleteBoxButton();
}

async function renderThumbnails() {
  const list = $('thumbnail-list');
  if (state.pages.length === 0) return;

  list.replaceChildren();
  for (let i = 0; i < state.pages.length; i++) {
    const page = state.pages[i];
    const item = el('div', {
      className: `thumb-item${i === state.activePageIndex ? ' active' : ''}`,
      draggable: 'true',
      dataset: { pageIndex: String(i) },
    });

    const wrap = el('div', { className: 'thumb-canvas-wrap' });
    const canvas = document.createElement('canvas');
    wrap.appendChild(canvas);

    const meta = el('div', { className: 'thumb-meta' });
    meta.appendChild(el('span', { className: 'thumb-title' }, `P${i + 1}`));
    const badges = el('div', { className: 'thumb-badges', dataset: { badgeHost: String(i) } });
    meta.appendChild(badges);

    const controls = el('div', { className: 'thumb-controls' });
    const btnUp = el('button', { className: 'thumb-btn', type: 'button', title: 'Move up' }, '↑');
    const btnDown = el('button', { className: 'thumb-btn', type: 'button', title: 'Move down' }, '↓');
    const btnRot = el('button', { className: 'thumb-btn', type: 'button', title: 'Rotate 90° CW' }, '↻');
    const btnDel = el('button', { className: 'thumb-btn del', type: 'button', title: 'Delete page' }, '×');

    btnUp.disabled = i === 0;
    btnDown.disabled = i === state.pages.length - 1;

    btnUp.addEventListener('click', (e) => { e.stopPropagation(); movePage(i, i - 1); });
    btnDown.addEventListener('click', (e) => { e.stopPropagation(); movePage(i, i + 1); });
    btnRot.addEventListener('click', (e) => { e.stopPropagation(); rotatePage(i); });
    btnDel.addEventListener('click', (e) => { e.stopPropagation(); deletePage(i); });

    controls.append(btnUp, btnDown, btnRot, btnDel);
    item.append(wrap, meta, controls);

    item.addEventListener('click', () => selectPage(i));
    item.addEventListener('dragstart', () => { state.dragPageIndex = i; });
    item.addEventListener('dragover', (e) => { e.preventDefault(); item.classList.add('drag-over'); });
    item.addEventListener('dragleave', () => item.classList.remove('drag-over'));
    item.addEventListener('drop', (e) => {
      e.preventDefault();
      item.classList.remove('drag-over');
      if (state.dragPageIndex !== null && state.dragPageIndex !== i) {
        movePage(state.dragPageIndex, i);
      }
      state.dragPageIndex = null;
    });

    list.appendChild(item);

    // Render thumbnail sequentially to keep memory footprint low
    try {
      if (page.sourceType === 'pdf') {
        const fileEntry = state.files.get(page.fileId);
        const pdfPage = await fileEntry.pdfDoc.getPage(page.sourcePageIndex + 1);
        const vp = pdfPage.getViewport({ scale: 1, rotation: ((pdfPage.rotate || 0) + (page.rotation || 0)) % 360 });
        const scale = Math.min(168 / vp.width, 150 / vp.height);
        await renderPageToCanvas(pdfPage, canvas, { scale, extraRotation: page.rotation || 0 });
      } else {
        await renderImageBytesToCanvas(page.imageBytes, canvas, { targetWidthPx: 152, extraRotation: page.rotation || 0 });
      }
    } catch {
      // leave blank frame if thumbnail fails
    }
  }

  updateThumbBadges();
}

function updateThumbBadges() {
  const items = document.querySelectorAll('.thumb-item');
  items.forEach((item, i) => {
    item.classList.toggle('active', i === state.activePageIndex);
    const host = item.querySelector('[data-badge-host]');
    if (!host || !state.pages[i]) return;
    host.replaceChildren();
    const p = state.pages[i];
    const pending = p.candidates.filter((c) => c.status === 'pending').length;
    const approved = getApprovedCountForPage(p);
    if (pending > 0) host.appendChild(el('span', { className: 'badge badge-amber', title: 'Unreviewed PII hits' }, `${pending}!`));
    if (approved > 0) host.appendChild(el('span', { className: 'badge badge-slate', title: 'Approved redactions' }, `${approved}■`));
    if (p.ocrText) host.appendChild(el('span', { className: 'badge badge-green', title: 'OCR complete' }, 'OCR'));
  });
}

async function selectPage(index) {
  if (index < 0 || index >= state.pages.length) return;
  state.activePageIndex = index;
  state.selectedBoxId = null;
  state.selectedBoxSource = null;
  updateThumbBadges();
  updateDeleteBoxButton();
  updateOcrTabUI();
  await renderActivePage();
}

async function movePage(fromIdx, toIdx) {
  if (toIdx < 0 || toIdx >= state.pages.length || fromIdx === toIdx) return;
  const activePage = getActivePage();
  const [moved] = state.pages.splice(fromIdx, 1);
  state.pages.splice(toIdx, 0, moved);
  state.activePageIndex = activePage ? state.pages.indexOf(activePage) : 0;
  await renderThumbnails();
  await renderActivePage();
  updateExportSummary();
}

async function rotatePage(index) {
  const page = state.pages[index];
  if (!page) return;
  pushUndo();
  page.rotation = (page.rotation + 90) % 360;
  page.manualBoxes = page.manualBoxes.map((b) => ({ ...b, ...rotateBoxCW90(b) }));
  page.candidates = page.candidates.map((c) => ({ ...c, box: rotateBoxCW90(c.box) }));
  page.linesCache = null; // re-extract for rotated orientation
  await renderThumbnails();
  if (index === state.activePageIndex) {
    await renderActivePage();
  }
}

async function deletePage(index) {
  if (state.pages.length === 0) return;
  state.pages.splice(index, 1);
  if (state.pages.length === 0) {
    clearAllDocuments();
    return;
  }
  state.activePageIndex = Math.min(state.activePageIndex, state.pages.length - 1);
  state.selectedBoxId = null;
  state.selectedBoxSource = null;
  refreshAllViews();
  await renderThumbnails();
  await renderActivePage();
}

async function renderActivePage() {
  const page = getActivePage();
  const canvas = $('pdf-canvas');
  const stage = $('page-stage');
  if (!page) return;

  const token = ++state.renderToken;
  const baseScale = 1.2 * state.zoom;

  if (page.sourceType === 'pdf') {
    const fileEntry = state.files.get(page.fileId);
    const pdfPage = await fileEntry.pdfDoc.getPage(page.sourcePageIndex + 1);
    if (token !== state.renderToken) return;
    const { widthPx, heightPx } = await renderPageToCanvas(pdfPage, canvas, {
      scale: baseScale,
      extraRotation: page.rotation || 0,
    });
    if (token !== state.renderToken) return;
    stage.style.width = `${widthPx}px`;
    stage.style.height = `${heightPx}px`;
  } else {
    const targetW = Math.max(200, Math.round(page.widthPt * baseScale));
    const { widthPx, heightPx } = await renderImageBytesToCanvas(page.imageBytes, canvas, {
      targetWidthPx: targetW,
      extraRotation: page.rotation || 0,
    });
    if (token !== state.renderToken) return;
    stage.style.width = `${widthPx}px`;
    stage.style.height = `${heightPx}px`;
  }

  $('zoom-label').textContent = `${Math.round(state.zoom * 100)}%`;
  $('active-page-meta').textContent = `Page ${state.activePageIndex + 1} of ${state.pages.length} · ${page.fileName}${page.rotation ? ` · ${page.rotation}°` : ''}`;
  renderOverlays();
}

function renderOverlays() {
  const layer = $('box-layer');
  layer.replaceChildren();
  layer.classList.toggle('select-mode', state.toolMode === 'select');

  const page = getActivePage();
  if (!page) return;

  const addBoxEl = (box, id, source, status, labelText) => {
    const div = el('div', {
      className: `redact-box ${status} ${state.previewMode}${state.selectedBoxId === id && state.selectedBoxSource === source ? ' selected' : ''}`,
      dataset: { boxId: id, boxSource: source },
    });
    div.style.left = `${box.x * 100}%`;
    div.style.top = `${box.y * 100}%`;
    div.style.width = `${box.w * 100}%`;
    div.style.height = `${box.h * 100}%`;

    const fill = box.fillColor || state.settings.burnColor || '#000000';
    if (status === 'approved' && state.previewMode === 'burned') {
      div.style.backgroundColor = fill;
      div.style.color = fill.toLowerCase() === '#ffffff' ? '#000000' : '#FFFFFF';
    }

    div.appendChild(el('span', { className: 'box-tag' }, labelText));
    const burnLabel = box.label || state.settings.burnLabel || '';
    if (burnLabel) {
      div.appendChild(el('span', { className: 'burn-label-text' }, burnLabel));
    }
    if (source === 'manual') {
      div.appendChild(el('div', { className: 'resize-handle', dataset: { resize: 'se' } }));
    }

    div.addEventListener('pointerdown', (e) => onBoxPointerDown(e, id, source));
    layer.appendChild(div);
  };

  for (const c of page.candidates) {
    if (c.status === 'dismissed') continue;
    addBoxEl(c.box, c.id, 'candidate', c.status, c.status === 'pending' ? `? ${c.ruleId}` : c.ruleId);
  }

  for (const b of page.manualBoxes) {
    addBoxEl(b, b.id, 'manual', 'approved', 'MANUAL');
  }
}

// Interactive Drawing / Moving / Resizing
let dragState = null;

function getNormalizedPoint(evt) {
  const rect = $('box-layer').getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (evt.clientX - rect.left) / Math.max(1, rect.width))),
    y: Math.max(0, Math.min(1, (evt.clientY - rect.top) / Math.max(1, rect.height))),
    rectW: rect.width,
    rectH: rect.height,
  };
}

function onLayerPointerDown(evt) {
  const page = getActivePage();
  if (!page || evt.target !== $('box-layer')) return;

  if (state.toolMode === 'select') {
    state.selectedBoxId = null;
    state.selectedBoxSource = null;
    updateDeleteBoxButton();
    renderOverlays();
    return;
  }

  // Draw new redaction rectangle
  const pt = getNormalizedPoint(evt);
  dragState = { kind: 'draw', startX: pt.x, startY: pt.y };
  $('box-layer').setPointerCapture(evt.pointerId);

  const preview = $('draw-preview');
  preview.hidden = false;
  preview.style.left = `${pt.x * 100}%`;
  preview.style.top = `${pt.y * 100}%`;
  preview.style.width = '0%';
  preview.style.height = '0%';
}

function onBoxPointerDown(evt, id, source) {
  evt.stopPropagation();
  const page = getActivePage();
  if (!page) return;

  state.selectedBoxId = id;
  state.selectedBoxSource = source;
  updateDeleteBoxButton();

  if (state.toolMode === 'draw' && source === 'manual') {
    renderOverlays();
    return;
  }

  const isResize = evt.target.dataset?.resize === 'se' && source === 'manual';
  const targetBox = source === 'manual'
    ? page.manualBoxes.find((b) => b.id === id)
    : page.candidates.find((c) => c.id === id)?.box;
  if (!targetBox) return;

  if (source === 'manual') {
    const pt = getNormalizedPoint(evt);
    dragState = {
      kind: isResize ? 'resize' : 'move',
      id,
      source,
      startX: pt.x,
      startY: pt.y,
      orig: { ...targetBox },
      pushed: false,
    };
    evt.currentTarget.setPointerCapture(evt.pointerId);
  }
  renderOverlays();
}

function onPointerMove(evt) {
  if (!dragState) return;
  const page = getActivePage();
  if (!page) return;
  const pt = getNormalizedPoint(evt);

  if (dragState.kind === 'draw') {
    const x = Math.min(dragState.startX, pt.x);
    const y = Math.min(dragState.startY, pt.y);
    const w = Math.abs(pt.x - dragState.startX);
    const h = Math.abs(pt.y - dragState.startY);
    const preview = $('draw-preview');
    preview.style.left = `${x * 100}%`;
    preview.style.top = `${y * 100}%`;
    preview.style.width = `${w * 100}%`;
    preview.style.height = `${h * 100}%`;
  } else if (dragState.kind === 'move' || dragState.kind === 'resize') {
    const box = page.manualBoxes.find((b) => b.id === dragState.id);
    if (!box) return;
    if (!dragState.pushed) {
      pushUndo();
      dragState.pushed = true;
    }
    const dx = pt.x - dragState.startX;
    const dy = pt.y - dragState.startY;
    if (dragState.kind === 'move') {
      box.x = Math.max(0, Math.min(1 - dragState.orig.w, dragState.orig.x + dx));
      box.y = Math.max(0, Math.min(1 - dragState.orig.h, dragState.orig.y + dy));
    } else {
      box.w = Math.max(0.015, Math.min(1 - dragState.orig.x, dragState.orig.w + dx));
      box.h = Math.max(0.012, Math.min(1 - dragState.orig.y, dragState.orig.h + dy));
    }
    renderOverlays();
  }
}

function onPointerUp(evt) {
  if (!dragState) return;
  const page = getActivePage();
  if (dragState.kind === 'draw' && page) {
    const pt = getNormalizedPoint(evt);
    const x = Math.min(dragState.startX, pt.x);
    const y = Math.min(dragState.startY, pt.y);
    const w = Math.abs(pt.x - dragState.startX);
    const h = Math.abs(pt.y - dragState.startY);
    $('draw-preview').hidden = true;

    if (w >= 0.012 && h >= 0.01) {
      pushUndo();
      const newBox = {
        id: nextId('box'),
        x,
        y,
        w,
        h,
        fillColor: state.settings.burnColor || '#000000',
        label: state.settings.burnLabel || '',
      };
      page.manualBoxes.push(newBox);
      state.selectedBoxId = newBox.id;
      state.selectedBoxSource = 'manual';
      refreshAllViews();
    }
  }
  dragState = null;
}

function deleteSelectedBox() {
  const page = getActivePage();
  if (!page || !state.selectedBoxId) return;
  pushUndo();
  if (state.selectedBoxSource === 'manual') {
    page.manualBoxes = page.manualBoxes.filter((b) => b.id !== state.selectedBoxId);
  } else if (state.selectedBoxSource === 'candidate') {
    const cand = page.candidates.find((c) => c.id === state.selectedBoxId);
    if (cand) cand.status = 'dismissed';
  }
  state.selectedBoxId = null;
  state.selectedBoxSource = null;
  refreshAllViews();
}

function updateDeleteBoxButton() {
  $('btn-delete-box').disabled = !state.selectedBoxId;
}

// PII Rules & Scan
function renderRulesList() {
  const host = $('pii-rules-list');
  host.replaceChildren();
  const allowed = new Set(state.caps.allowedPiiRules);

  for (const rule of PII_RULES) {
    const isUnlocked = allowed.has(rule.id);
    const row = el('div', { className: `rule-row${isUnlocked ? '' : ' locked'}` });
    const label = el('label');
    const chk = el('input', { type: 'checkbox', dataset: { ruleId: rule.id } });
    chk.checked = isUnlocked && state.enabledRules.has(rule.id);
    chk.disabled = !isUnlocked;

    chk.addEventListener('change', () => {
      if (chk.checked) state.enabledRules.add(rule.id);
      else state.enabledRules.delete(rule.id);
    });

    label.append(chk, el('span', {}, rule.label));
    row.appendChild(label);

    if (!isUnlocked) {
      const proTag = el('span', { className: 'tag-pro', title: 'Unlock with Pro license' }, 'PRO');
      row.addEventListener('click', (e) => {
        if (e.target === chk) return;
        openLicenseModal(
          `${rule.label} detection is included in RedactVault Pro ($8 Early Bird one-time (reg. $19)).`,
          `Unlock ${rule.label} & full PII scan offline`
        );
      });
      row.appendChild(proTag);
    }

    host.appendChild(row);
  }
}

function parseCustomInputs() {
  const keywords = $('custom-keywords')
    .value.split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const regexLines = $('custom-regex')
    .value.split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  const errBox = $('custom-regex-error');
  const validRegexes = [];
  for (const pattern of regexLines) {
    const check = validateCustomRegex(pattern);
    if (!check.valid) {
      errBox.textContent = `Invalid regex "${pattern}": ${check.error}`;
      errBox.hidden = false;
      return { ok: false };
    }
    validRegexes.push(pattern);
  }
  errBox.hidden = true;
  return { ok: true, keywords, regexes: validRegexes };
}

async function ensureLinesCached(page) {
  if (page.sourceType === 'pdf' && page.linesCache === null) {
    const fileEntry = state.files.get(page.fileId);
    const pdfPage = await fileEntry.pdfDoc.getPage(page.sourcePageIndex + 1);
    page.linesCache = await extractPageLines(pdfPage, page.rotation || 0);
    page.hasTextLayer = page.linesCache.length > 0;
  }
  return page.linesCache || [];
}

async function runPiiScan({ onlyOcr = false } = {}) {
  if (state.pages.length === 0) return;

  const allowedRules = filterRulesForTier([...state.enabledRules], state.caps.allowedPiiRules);
  let customKeywords = [];
  let customRegexes = [];

  if (state.caps.allowCustomRules) {
    const parsed = parseCustomInputs();
    if (!parsed.ok) {
      switchTab('scan');
      return;
    }
    customKeywords = parsed.keywords;
    customRegexes = parsed.regexes;
  }

  pushUndo();
  let newHits = 0;

  for (const page of state.pages) {
    const existingKeys = new Set(
      page.candidates
        .filter((c) => c.status !== 'dismissed')
        .map((c) => `${c.ruleId}:${c.matchText.toLowerCase()}:${Math.round(c.box.y * 50)}:${Math.round(c.box.x * 50)}`)
    );

    const addHits = (hits) => {
      for (const h of hits) {
        const key = `${h.ruleId}:${h.matchText.toLowerCase()}:${Math.round(h.box.y * 50)}:${Math.round(h.box.x * 50)}`;
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        page.candidates.push(h);
        newHits++;
      }
    };

    if (!onlyOcr && page.sourceType === 'pdf') {
      const lines = await ensureLinesCached(page);
      if (lines.length > 0) {
        addHits(scanLineItems(lines, {
          pageId: page.id,
          enabledRules: allowedRules,
          customKeywords,
          customRegexes,
          source: 'pdf-text',
        }));
      }
    }

    if (page.ocrWords && page.ocrWords.length > 0) {
      const ocrLines = ocrWordsToLines(page.ocrWords, page.ocrImgWidth, page.ocrImgHeight);
      addHits(scanLineItems(ocrLines, {
        pageId: page.id,
        enabledRules: allowedRules,
        customKeywords,
        customRegexes,
        source: 'ocr',
      }));
    }
  }

  switchTab('scan');
  refreshAllViews();
  if (newHits > 0) {
    showToast(`Found ${newHits} unreviewed PII candidate${newHits === 1 ? '' : 's'}. Review and approve each before export.`, 'info', 4500);
  } else {
    showToast('Scan complete — no new PII matches found with enabled rules.', 'success');
  }
}

function renderReviewQueue() {
  const queue = $('review-queue');
  const all = getAllCandidates();
  const pendingCount = all.filter((x) => x.cand.status === 'pending').length;
  const approvedCount = all.filter((x) => x.cand.status === 'approved').length;

  $('pending-count-pill').textContent = `${pendingCount} unreviewed`;
  $('approved-count-pill').textContent = `${approvedCount} approved`;
  $('tab-pending-badge').textContent = String(pendingCount);
  $('tab-pending-badge').hidden = pendingCount === 0;
  $('btn-approve-all').disabled = pendingCount === 0;
  $('btn-dismiss-all').disabled = pendingCount === 0;

  if (all.length === 0) {
    queue.replaceChildren(
      el('div', { className: 'empty-inline' }, 'No candidates detected yet. Run a scan or draw boxes directly on the page.')
    );
    return;
  }

  queue.replaceChildren();
  for (const { pageIndex, cand } of all) {
    const item = el('div', { className: `cand-item ${cand.status}` });
    const top = el('div', { className: 'cand-top' });
    top.append(
      el('span', { className: 'cand-label' }, cand.ruleLabel),
      el('span', { className: 'cand-page' }, `P${pageIndex + 1} · ${cand.source === 'ocr' ? 'OCR' : 'PDF'}`)
    );

    const val = el('div', { className: 'cand-value' }, `${cand.matchText}`);
    const actions = el('div', { className: 'cand-actions' });

    const btnJump = el('button', { className: 'btn btn-ghost btn-xs', type: 'button' }, 'View');
    btnJump.addEventListener('click', () => {
      state.selectedBoxId = cand.id;
      state.selectedBoxSource = 'candidate';
      selectPage(pageIndex);
    });
    actions.appendChild(btnJump);

    if (cand.status !== 'approved') {
      const btnApp = el('button', { className: 'btn btn-secondary btn-xs', type: 'button' }, 'Approve');
      btnApp.addEventListener('click', () => {
        pushUndo();
        cand.status = 'approved';
        refreshAllViews();
      });
      actions.appendChild(btnApp);
    }

    if (cand.status !== 'dismissed') {
      const btnDis = el('button', { className: 'btn btn-ghost btn-xs', type: 'button' }, 'Dismiss');
      btnDis.addEventListener('click', () => {
        pushUndo();
        cand.status = 'dismissed';
        refreshAllViews();
      });
      actions.appendChild(btnDis);
    } else {
      const btnRes = el('button', { className: 'btn btn-ghost btn-xs', type: 'button' }, 'Restore');
      btnRes.addEventListener('click', () => {
        pushUndo();
        cand.status = 'pending';
        refreshAllViews();
      });
      actions.appendChild(btnRes);
    }

    item.append(top, val, actions);
    queue.appendChild(item);
  }
}

// Profiles UI
function renderProfilesSelect() {
  const sel = $('profile-select');
  sel.replaceChildren(el('option', { value: '' }, 'Saved Profiles…'));
  for (const prof of state.profiles) {
    sel.appendChild(el('option', { value: prof.id }, prof.name));
  }
}

// Local Offscreen OCR
function updateOcrTabUI() {
  const page = getActivePage();
  const text = page?.ocrText || '';
  $('ocr-output-text').value = text;
  $('btn-ocr-copy').disabled = !text;
  $('btn-ocr-download').disabled = !text;
  $('btn-ocr-scan-pii').disabled = !text;
  const conf = $('ocr-conf-badge');
  if (text && typeof page.ocrConfidence === 'number') {
    conf.textContent = `${Math.round(page.ocrConfidence)}% conf`;
    conf.hidden = false;
  } else {
    conf.hidden = true;
  }
}

async function ensureOffscreenReady() {
  const res = await chrome.runtime.sendMessage({
    target: 'background',
    type: 'ENSURE_OFFSCREEN_OCR',
  });
  if (!res?.ok) {
    throw new Error(res?.error || 'Could not initialize MV3 offscreen document.');
  }
  // Brief ping retry until offscreen.js registers listener
  for (let i = 0; i < 15; i++) {
    try {
      const ping = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'OCR_PING' });
      if (ping?.ok) return;
    } catch {
      // wait briefly
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for offscreen OCR document.');
}

async function runLocalOcr() {
  if (!state.caps.allowOcr) {
    openLicenseModal(
      '100% local Tesseract.js OCR is included in RedactVault Pro ($8 Early Bird one-time (reg. $19)).',
      'Unlock 100% offline Tesseract OCR in Chrome'
    );
    return;
  }
  if (state.pages.length === 0 || state.ocrJobId) return;

  const scope = $('ocr-scope').value;
  let targetIndices = [];
  if (scope === 'current') {
    if (state.activePageIndex >= 0) targetIndices = [state.activePageIndex];
  } else if (scope === 'scanned') {
    for (let i = 0; i < state.pages.length; i++) {
      const p = state.pages[i];
      if (p.sourceType === 'image') {
        targetIndices.push(i);
      } else {
        const lines = await ensureLinesCached(p);
        if (lines.length === 0) targetIndices.push(i);
      }
    }
  } else {
    targetIndices = state.pages.map((_, idx) => idx);
  }

  if (targetIndices.length === 0) {
    showToast('No scanned/image pages found for OCR. Select "All Pages" or "Current Page".', 'info');
    return;
  }

  const jobId = nextId('ocr');
  state.ocrJobId = jobId;
  state.ocrCancelRequested = false;

  $('btn-run-ocr').disabled = true;
  $('btn-cancel-ocr').hidden = false;
  $('ocr-progress-wrap').hidden = false;
  $('ocr-progress-bar').style.width = '2%';
  $('ocr-status-text').textContent = 'Starting local OCR engine…';
  $('ocr-pct-text').textContent = '0%';

  try {
    await ensureOffscreenReady();

    for (let step = 0; step < targetIndices.length; step++) {
      if (state.ocrCancelRequested) break;
      const pageIdx = targetIndices[step];
      const page = state.pages[pageIdx];

      $('ocr-status-text').textContent = `Page ${pageIdx + 1} (${step + 1}/${targetIndices.length}): rendering…`;
      const canvas = document.createElement('canvas');
      let imgW = 0;
      let imgH = 0;

      if (page.sourceType === 'pdf') {
        const fileEntry = state.files.get(page.fileId);
        const pdfPage = await fileEntry.pdfDoc.getPage(page.sourcePageIndex + 1);
        const res = await renderPageToCanvas(pdfPage, canvas, { scale: 200 / 72, extraRotation: page.rotation || 0 });
        imgW = res.widthPx;
        imgH = res.heightPx;
      } else {
        const targetW = Math.min(2000, Math.max(page.pixelWidth || 1200, 1200));
        const res = await renderImageBytesToCanvas(page.imageBytes, canvas, { targetWidthPx: targetW, extraRotation: page.rotation || 0 });
        imgW = res.widthPx;
        imgH = res.heightPx;
      }

      const imageDataUrl = canvas.toDataURL('image/png');
      // Dispose temporary canvas immediately to prevent OOM on 50+ page PDFs
      canvas.width = 0;
      canvas.height = 0;

      const reply = await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'OCR_RECOGNIZE_PAGE',
        jobId,
        pageIndex: pageIdx,
        imageDataUrl,
        imageWidth: imgW,
        imageHeight: imgH,
      });

      if (state.ocrCancelRequested || reply?.cancelled) {
        break;
      }
      if (!reply?.ok) {
        throw new Error(reply?.error || `OCR failed on page ${pageIdx + 1}`);
      }

      page.ocrText = reply.text || '';
      page.ocrConfidence = reply.confidence || 0;
      page.ocrWords = reply.words || [];
      page.ocrImgWidth = reply.imageWidth || imgW;
      page.ocrImgHeight = reply.imageHeight || imgH;

      const pct = Math.round(((step + 1) / targetIndices.length) * 100);
      $('ocr-progress-bar').style.width = `${pct}%`;
      $('ocr-pct-text').textContent = `${pct}%`;
      updateThumbBadges();
      updateOcrTabUI();
    }

    if (state.ocrCancelRequested) {
      showToast('Local OCR cancelled.', 'info');
      $('ocr-status-text').textContent = 'Cancelled';
    } else {
      showToast(`Local OCR completed for ${targetIndices.length} page${targetIndices.length === 1 ? '' : 's'}.`, 'success');
      $('ocr-status-text').textContent = 'Complete';
    }
  } catch (err) {
    showToast(`Local OCR error: ${String(err?.message || err)}`, 'error', 5500);
    $('ocr-status-text').textContent = 'Error';
  } finally {
    state.ocrJobId = null;
    state.ocrCancelRequested = false;
    $('btn-run-ocr').disabled = state.pages.length === 0;
    $('btn-cancel-ocr').hidden = true;
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'OCR_TERMINATE' }).catch(() => {});
  }
}

async function cancelOcr() {
  if (!state.ocrJobId) return;
  const jobId = state.ocrJobId;
  state.ocrCancelRequested = true;
  await chrome.runtime.sendMessage({ target: 'offscreen', type: 'OCR_CANCEL', jobId }).catch(() => {});
}

// Export & Verification
function updateExportSummary() {
  const box = $('export-summary-box');
  if (state.pages.length === 0) {
    box.textContent = 'Load a document to preview export scope.';
    return;
  }
  const flattenAll = $('opt-flatten-all').checked;
  const pending = getPendingCount();
  let redactedPages = 0;
  let totalApproved = 0;
  for (const p of state.pages) {
    const cnt = getApprovedCountForPage(p);
    totalApproved += cnt;
    if (cnt > 0 || p.sourceType === 'image' || flattenAll) redactedPages++;
  }
  const overFreeLimit = state.pages.length > state.caps.maxPagesPerPdf;
  box.textContent =
    `${state.pages.length} total page${state.pages.length === 1 ? '' : 's'} · ` +
    `${redactedPages} will be pixel-burned (${totalApproved} approved box${totalApproved === 1 ? '' : 'es'})` +
    (pending > 0 ? ` · ${pending} unreviewed pending!` : '') +
    (overFreeLimit ? ` · Exceeds Free limit (${state.caps.maxPagesPerPdf} pages)` : '');
}

async function runExportAndVerify() {
  if (state.pages.length === 0) return;

  // Enforce Free Tier page limit cleanly
  if (state.pages.length > state.caps.maxPagesPerPdf) {
    openLicenseModal(
      `This document has ${state.pages.length} pages. Free tier exports up to ${state.caps.maxPagesPerPdf} pages per PDF — upgrade to Pro ($8 Early Bird one-time (reg. $19)) for unlimited pages.`,
      `Unlock all ${state.pages.length} pages + permanent pixel-burn offline`
    );
    return;
  }

  // Enforce explicit human review before export
  const pending = getPendingCount();
  if (pending > 0) {
    switchTab('scan');
    showToast(`Review required: ${pending} unreviewed PII candidate${pending === 1 ? '' : 's'} must be approved or dismissed before export.`, 'error', 5000);
    return;
  }

  const dpi = Number($('export-dpi').value) || 200;
  if (!state.caps.allowedDpis.includes(dpi)) {
    openLicenseModal(
      `${dpi} DPI archival export is included in RedactVault Pro ($8 Early Bird one-time (reg. $19)).`,
      `Unlock ${dpi} DPI archival pixel-burn export`
    );
    return;
  }

  const stripMetadata = $('opt-strip-meta').checked;
  const flattenAll = $('opt-flatten-all').checked;
  const embedOcrOverlay = $('opt-ocr-overlay').checked;
  const rawName = $('export-filename').value.trim() || 'redacted-output.pdf';
  const outFilename = rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName}.pdf`;

  $('btn-export-pdf').disabled = true;
  $('export-progress-wrap').hidden = false;
  $('export-progress-bar').style.width = '5%';

  try {
    // Collect every string that should be unrecoverable after pixel-burn
    const redactedTerms = new Set();
    const exportPages = [];
    for (const p of state.pages) {
      const approvedBoxes = getApprovedBoxesForPage(p);
      for (const c of p.candidates) {
        if (c.status === 'approved' && c.matchText) {
          redactedTerms.add(c.matchText);
        }
      }
      if (p.manualBoxes.length > 0 && p.sourceType === 'pdf') {
        const lines = await ensureLinesCached(p);
        for (const t of extractTextIntersectingBoxes(lines, p.manualBoxes)) {
          redactedTerms.add(t);
        }
      }
      exportPages.push({
        ...p,
        approvedBoxes,
      });
    }

    const result = await exportRedactedPdf(exportPages, state.files, {
      dpi,
      stripMetadata,
      flattenAll,
      embedOcrOverlay,
      onProgress: ({ current, total, label }) => {
        const pct = Math.round((current / total) * 85);
        $('export-progress-bar').style.width = `${pct}%`;
        $('export-status-text').textContent = label;
        $('export-pct-text').textContent = `${pct}%`;
      },
    });

    $('export-status-text').textContent = 'Running Verify Redaction self-check…';
    $('export-progress-bar').style.width = '94%';
    $('export-pct-text').textContent = '94%';

    const verification = await verifyRedactedPdf(result.bytes, {
      flattenedPageIndices: result.flattenedPageIndices,
      redactedTerms: [...redactedTerms],
      expectMetadataStripped: stripMetadata,
    });

    state.lastVerifyResult = verification;
    renderVerificationCard(verification);

    // Trigger local file download
    const blob = new Blob([result.bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = outFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);

    $('export-progress-bar').style.width = '100%';
    $('export-pct-text').textContent = '100%';
    $('export-status-text').textContent = verification.passed ? 'Exported & verified' : 'Exported with warnings';

    if (verification.passed) {
      showToast('Exported & Verified: 0 text chars on redacted pages, 0 leaked strings.', 'success', 4500);
    } else {
      showToast('Export verification detected a warning — inspect the Verification card immediately.', 'error', 6000);
    }
  } catch (err) {
    showToast(`Export failed: ${String(err?.message || err)}`, 'error', 5500);
  } finally {
    $('btn-export-pdf').disabled = state.pages.length === 0;
  }
}

function renderVerificationCard(v) {
  const card = $('verify-card');
  card.hidden = false;
  card.classList.toggle('failed', !v.passed);

  const badge = $('verify-badge');
  badge.className = `badge ${v.passed ? 'badge-green' : 'badge-red'}`;
  badge.textContent = v.passed ? 'Redaction Verified' : 'Verification Warning';

  $('verify-time').textContent = new Date(v.verifiedAt).toLocaleTimeString();
  $('verify-pages').textContent = String(v.checkedPages);
  $('verify-flattened').textContent = `${v.flattenedPagesCount} (${v.flattenedPagesClean ? 'clean' : 'ERROR'})`;
  $('verify-leaked').textContent = String(v.leakedTerms.length);
  $('verify-meta').textContent = v.metadataClean ? 'Clean' : `Residual: ${v.residualMetadataKeys.join(', ')}`;
  $('verify-sha256').textContent = v.sha256;

  $('verify-message').textContent = v.passed
    ? 'Re-parsed exported PDF bytes with pdf.js. Confirmed zero extractable text on every redacted/flattened page, zero leaked strings, and clean metadata.'
    : `Attention: ${!v.flattenedPagesClean ? 'Flattened page still contains text. ' : ''}${v.leakedTerms.length ? `Leaked terms: ${v.leakedTerms.join(', ')}. ` : ''}${!v.metadataClean ? `Metadata remaining: ${v.residualMetadataKeys.join(', ')}.` : ''}`;

  const details = $('verify-details-list');
  details.replaceChildren();
  for (const pd of v.pageDetails) {
    details.appendChild(el('div', {}, `Page ${pd.pageNumber}: ${pd.isFlattened ? 'Pixel-Burned' : 'Copied'} · ${pd.extractedChars} chars extracted · ${pd.clean ? 'PASS' : 'FAIL'}`));
  }
}

// Tabs
function switchTab(name) {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === name;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  for (const key of ['scan', 'ocr', 'export']) {
    const panel = $(`tab-panel-${key}`);
    panel.hidden = key !== name;
    panel.classList.toggle('active', key === name);
  }
}

// Event Wiring
function bindEvents() {
  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Top bar
  $('btn-airgap').addEventListener('click', () => { $('modal-airgap').hidden = false; });
  $('btn-tier').addEventListener('click', () => openLicenseModal(''));
  $('btn-theme').addEventListener('click', async () => {
    const next = state.settings.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    await saveSettings({ theme: next });
  });

  const openFilePicker = () => {
    const inp = $('file-input');
    inp.value = '';
    inp.click();
  };
  $('btn-add-files').addEventListener('click', openFilePicker);
  $('btn-drop-browse').addEventListener('click', openFilePicker);
  $('btn-load-sample').addEventListener('click', async () => {
    const btn = $('btn-load-sample');
    btn.disabled = true;
    try {
      const bytes = await buildSampleContractPdfBytes();
      const sampleFile = new File([bytes], 'sample-contract-redactvault.pdf', { type: 'application/pdf' });
      await handleFiles([sampleFile]);
      showToast('Loaded 2-page sample contract. Click "Scan PII" or draw boxes, then Burn & Export!', 'success', 4500);
    } catch (err) {
      showToast(`Failed to generate sample PDF: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
    }
  });
  $('btn-merge-more').addEventListener('click', openFilePicker);
  $('file-input').addEventListener('change', (e) => handleFiles(e.target.files));
  $('btn-clear-all').addEventListener('click', clearAllDocuments);

  // Drag & Drop across entire window
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      dragDepth++;
      $('drag-overlay').hidden = false;
    }
  });
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $('drag-overlay').hidden = true;
  });
  window.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      dragDepth = 0;
      $('drag-overlay').hidden = true;
      handleFiles(e.dataTransfer.files);
    }
  });

  // Viewer toolbar
  $('tool-draw').addEventListener('click', () => {
    state.toolMode = 'draw';
    $('tool-draw').classList.add('active');
    $('tool-select').classList.remove('active');
    renderOverlays();
  });
  $('tool-select').addEventListener('click', () => {
    state.toolMode = 'select';
    $('tool-select').classList.add('active');
    $('tool-draw').classList.remove('active');
    renderOverlays();
  });
  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);
  $('btn-delete-box').addEventListener('click', deleteSelectedBox);

  $('btn-preview-mode').addEventListener('click', () => {
    state.previewMode = state.previewMode === 'burned' ? 'translucent' : 'burned';
    $('btn-preview-mode').textContent = state.previewMode === 'burned' ? 'Preview: Burned' : 'Preview: Review';
    renderOverlays();
  });
  $('burn-color').addEventListener('change', async (e) => {
    state.settings.burnColor = e.target.value;
    await saveSettings({ burnColor: e.target.value });
    renderOverlays();
  });
  $('burn-label').addEventListener('input', async (e) => {
    state.settings.burnLabel = e.target.value;
    await saveSettings({ burnLabel: e.target.value });
    renderOverlays();
  });

  $('btn-zoom-in').addEventListener('click', () => { state.zoom = Math.min(2.5, Number((state.zoom + 0.15).toFixed(2))); renderActivePage(); });
  $('btn-zoom-out').addEventListener('click', () => { state.zoom = Math.max(0.5, Number((state.zoom - 0.15).toFixed(2))); renderActivePage(); });
  $('btn-fit-width').addEventListener('click', () => {
    const page = getActivePage();
    if (!page) return;
    const avail = $('viewer-scroll').clientWidth - 48;
    state.zoom = Math.max(0.5, Math.min(2.0, avail / (page.widthPt * 1.2)));
    renderActivePage();
  });

  $('btn-page-rotate').addEventListener('click', () => { if (state.activePageIndex >= 0) rotatePage(state.activePageIndex); });
  $('btn-page-delete').addEventListener('click', () => { if (state.activePageIndex >= 0) deletePage(state.activePageIndex); });

  // Canvas overlay pointer events
  $('box-layer').addEventListener('pointerdown', onLayerPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedBoxId) {
      e.preventDefault();
      deleteSelectedBox();
    }
  });

  // PII Scan & Review
  $('btn-run-scan').addEventListener('click', () => runPiiScan({ onlyOcr: false }));
  $('btn-approve-all').addEventListener('click', () => {
    const cnt = getPendingCount();
    $('approve-all-summary').textContent = `You are about to approve ${cnt} unreviewed PII candidate${cnt === 1 ? '' : 's'} across this document for permanent pixel-burn redaction.`;
    $('chk-confirm-human-review').checked = false;
    $('btn-confirm-approve-all').disabled = true;
    $('modal-approve-all').hidden = false;
  });
  $('chk-confirm-human-review').addEventListener('change', (e) => {
    $('btn-confirm-approve-all').disabled = !e.target.checked;
  });
  $('btn-confirm-approve-all').addEventListener('click', () => {
    pushUndo();
    for (const p of state.pages) {
      for (const c of p.candidates) {
        if (c.status === 'pending') c.status = 'approved';
      }
    }
    closeModal('modal-approve-all');
    refreshAllViews();
    showToast('All pending candidates approved for pixel-burn export.', 'success');
  });
  $('btn-dismiss-all').addEventListener('click', () => {
    pushUndo();
    for (const p of state.pages) {
      for (const c of p.candidates) {
        if (c.status === 'pending') c.status = 'dismissed';
      }
    }
    refreshAllViews();
    showToast('All pending candidates dismissed.');
  });

  // Profiles
  $('profile-select').addEventListener('change', (e) => {
    const prof = state.profiles.find((p) => p.id === e.target.value);
    if (!prof) return;
    state.enabledRules = new Set(prof.enabledRules);
    $('custom-keywords').value = (prof.customKeywords || []).join(', ');
    $('custom-regex').value = (prof.customRegexes || []).join('\n');
    renderRulesList();
    showToast(`Loaded profile "${prof.name}".`);
  });
  $('btn-save-profile').addEventListener('click', async () => {
    if (!state.caps.allowProfiles) {
      openLicenseModal(
        'Saved redaction profiles require RedactVault Pro ($8 Early Bird one-time (reg. $19)).',
        'Unlock saved redaction profiles offline'
      );
      return;
    }
    const parsed = parseCustomInputs();
    if (!parsed.ok) return;
    const name = prompt('Enter a name for this redaction profile:', 'Legal Default');
    if (!name) return;
    state.profiles = await saveProfile({
      name,
      enabledRules: [...state.enabledRules],
      customKeywords: parsed.keywords,
      customRegexes: parsed.regexes,
    });
    renderProfilesSelect();
    showToast(`Saved profile "${name}".`, 'success');
  });
  $('btn-del-profile').addEventListener('click', async () => {
    const id = $('profile-select').value;
    if (!id) return;
    state.profiles = await deleteProfile(id);
    renderProfilesSelect();
    showToast('Deleted profile.');
  });

  // OCR
  $('btn-run-ocr').addEventListener('click', runLocalOcr);
  $('btn-cancel-ocr').addEventListener('click', cancelOcr);
  $('btn-ocr-scan-pii').addEventListener('click', () => runPiiScan({ onlyOcr: true }));
  $('btn-ocr-copy').addEventListener('click', async () => {
    const txt = $('ocr-output-text').value;
    if (!txt) return;
    await navigator.clipboard.writeText(txt).catch(() => {});
    showToast('Copied OCR text to clipboard.', 'success');
  });
  $('btn-ocr-download').addEventListener('click', () => {
    const page = getActivePage();
    if (!page?.ocrText) return;
    const blob = new Blob([page.ocrText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${page.fileName.replace(/\.[^.]+$/, '')}-p${state.activePageIndex + 1}-ocr.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });

  // Export
  $('export-dpi').addEventListener('change', async (e) => {
    const val = Number(e.target.value);
    if (!state.caps.allowedDpis.includes(val)) {
      e.target.value = '200';
      openLicenseModal(
        '300 DPI archival export requires RedactVault Pro ($8 Early Bird one-time (reg. $19)).',
        'Unlock 300 DPI archival pixel-burn export'
      );
      return;
    }
    state.settings.dpi = val;
    await saveSettings({ dpi: val });
  });
  $('opt-strip-meta').addEventListener('change', async (e) => {
    state.settings.stripMetadata = e.target.checked;
    await saveSettings({ stripMetadata: e.target.checked });
  });
  $('opt-flatten-all').addEventListener('change', async (e) => {
    state.settings.flattenAll = e.target.checked;
    await saveSettings({ flattenAll: e.target.checked });
    updateExportSummary();
  });
  $('btn-export-pdf').addEventListener('click', runExportAndVerify);

  // License Modal Actions
  $('btn-license-activate').addEventListener('click', async () => {
    const key = $('license-key-input').value.trim();
    const fb = $('license-feedback');
    const btn = $('btn-license-activate');
    btn.disabled = true;
    btn.textContent = 'Checking…';
    fb.hidden = true;
    try {
      const res = await unlockWithLicenseKey(key);
      if (!res.ok) {
        fb.textContent = res.error || 'Invalid license key.';
        fb.hidden = false;
        return;
      }
      await refreshLicenseState();
      showToast('RedactVault Pro unlocked! Thank you.', 'success', 4500);
      closeModal('modal-license');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Activate';
    }
  });

  $('btn-license-revalidate').addEventListener('click', async () => {
    const res = await revalidateStoredLicense();
    if (res.ok) {
      await refreshLicenseState();
      showToast('License key re-validated successfully.', 'success');
    } else {
      showToast(res.error || 'Re-validation failed.', 'error');
      await refreshLicenseState();
    }
  });

  $('btn-license-deactivate').addEventListener('click', async () => {
    await deactivateLicenseKey();
    await refreshLicenseState();
    showToast('License key deactivated on this browser.');
  });

  // Close modal buttons & backdrop click
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) bd.hidden = true;
    });
  });

  // Progress messages from MV3 Offscreen OCR Document
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || msg.target !== 'workbench' || msg.type !== 'OCR_PROGRESS') return;
      if (msg.jobId !== state.ocrJobId) return;
      const pct = Math.round((msg.progress || 0) * 100);
      $('ocr-status-text').textContent = `Page ${msg.pageIndex + 1}: ${msg.status}`;
      $('ocr-pct-text').textContent = `${pct}%`;
      $('ocr-progress-bar').style.width = `${Math.max(4, pct)}%`;
    });
  }
}

// Init
async function init() {
  state.settings = await loadSettings();
  state.profiles = await loadProfiles();
  applyTheme(state.settings.theme);

  $('export-dpi').value = String(state.settings.dpi || 200);
  $('opt-strip-meta').checked = state.settings.stripMetadata !== false;
  $('opt-flatten-all').checked = Boolean(state.settings.flattenAll);
  $('burn-color').value = state.settings.burnColor || '#000000';
  $('burn-label').value = state.settings.burnLabel || '';

  renderProfilesSelect();
  bindEvents();
  await refreshLicenseState();
  refreshAllViews();
}

init().catch((err) => {
  console.error('[RedactVault] Initialization error:', err);
});
