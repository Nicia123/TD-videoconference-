/**
 * public/js/photo.js
 * Capture de frame vidéo + filtres pixel-par-pixel (Canvas API)
 */
'use strict';

let originalImageData = null;
let activeFilter      = 'original';
let captureCtx        = null;
let photoCanvas;

document.addEventListener('DOMContentLoaded', () => {
  photoCanvas = document.getElementById('photo-canvas');
  captureCtx  = photoCanvas ? photoCanvas.getContext('2d') : null;

  document.getElementById('btn-filter-original')?.addEventListener('click', () => applyFilter('original'));
  document.getElementById('btn-filter-gray')    ?.addEventListener('click', () => applyFilter('grayscale'));
  document.getElementById('btn-filter-invert')  ?.addEventListener('click', () => applyFilter('invert'));
  document.getElementById('btn-save-photo')     ?.addEventListener('click', savePhotoToServer);
  document.getElementById('btn-download-photo') ?.addEventListener('click', downloadPhoto);
  document.getElementById('btn-close-modal')    ?.addEventListener('click', closeModal);

  document.getElementById('photo-modal')?.addEventListener('click', (e) => {
    if (e.target === document.getElementById('photo-modal')) closeModal();
  });
});

function takeSnapshot(videoEl, roomId, username) {
  if (!videoEl || !videoEl.srcObject) {
    window.showToast?.('❌ Aucun flux vidéo disponible.', 'error');
    return;
  }
  if (!captureCtx) {
    window.showToast?.('❌ Canvas non disponible.', 'error');
    return;
  }

  const w = videoEl.videoWidth  || 640;
  const h = videoEl.videoHeight || 480;
  photoCanvas.width  = w;
  photoCanvas.height = h;

  captureCtx.drawImage(videoEl, 0, 0, w, h);
  originalImageData = captureCtx.getImageData(0, 0, w, h);

  photoCanvas.dataset.roomId   = roomId;
  photoCanvas.dataset.username = username;

  activeFilter = 'original';
  updateFilterDescription('original');
  document.getElementById('photo-modal').classList.remove('hidden');
}

function applyFilter(filterName) {
  if (!originalImageData || !captureCtx) return;
  activeFilter = filterName;

  const imageData = captureCtx.createImageData(originalImageData);
  const src = originalImageData.data;
  const dst = imageData.data;

  for (let i = 0; i < src.length; i += 4) {
    const r = src[i], g = src[i+1], b = src[i+2], a = src[i+3];

    if (filterName === 'grayscale') {
      const L = Math.round(0.299*r + 0.587*g + 0.114*b);
      dst[i] = dst[i+1] = dst[i+2] = L;
      dst[i+3] = a;
    } else if (filterName === 'invert') {
      dst[i] = 255-r; dst[i+1] = 255-g; dst[i+2] = 255-b; dst[i+3] = a;
    } else {
      dst[i] = r; dst[i+1] = g; dst[i+2] = b; dst[i+3] = a;
    }
  }

  captureCtx.putImageData(imageData, 0, 0);
  updateFilterDescription(filterName);
  highlightActiveFilter(filterName);
}

function updateFilterDescription(filterName) {
  const el = document.getElementById('filter-description');
  if (!el) return;
  const map = {
    original:  'Aucun filtre – image originale.',
    grayscale: '⬛ Niveaux de gris : L = 0.299·R + 0.587·G + 0.114·B',
    invert:    '🔄 Négatif : R\'=255−R, G\'=255−G, B\'=255−B',
  };
  el.textContent = map[filterName] || '';
}

function highlightActiveFilter(filterName) {
  document.querySelectorAll('.filter-buttons .btn').forEach(btn => {
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-ghost');
  });
  const map = { original:'btn-filter-original', grayscale:'btn-filter-gray', invert:'btn-filter-invert' };
  const btn = document.getElementById(map[filterName]);
  if (btn) { btn.classList.remove('btn-ghost'); btn.classList.add('btn-primary'); }
}

async function savePhotoToServer() {
  const canvas   = document.getElementById('photo-canvas');
  const roomId   = canvas.dataset.roomId;
  const username = canvas.dataset.username;
  if (!roomId || !username) { window.showToast?.('❌ Informations manquantes.', 'error'); return; }

  const imageData = canvas.toDataURL('image/png');
  try {
    const res  = await fetch('/api/photos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId, username, imageData, filter: activeFilter }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erreur serveur');
    window.showToast?.('✅ Photo sauvegardée !', 'success');
    closeModal();
  } catch (err) {
    window.showToast?.('❌ ' + err.message, 'error');
  }
}

function downloadPhoto() {
  const canvas   = document.getElementById('photo-canvas');
  const username = canvas.dataset.username || 'capture';
  const a = document.createElement('a');
  a.download = `${username}_${activeFilter}_${Date.now()}.png`;
  a.href = canvas.toDataURL('image/png');
  a.click();
}

function closeModal() {
  document.getElementById('photo-modal').classList.add('hidden');
  originalImageData = null;
  activeFilter = 'original';
}

window.takeSnapshot = takeSnapshot;
