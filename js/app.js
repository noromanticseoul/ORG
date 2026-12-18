import { FILTERS, SLOT_COUNT, getFilter } from './filters/index.js';
import { mapToPalette } from './filters/pixel.js';
import { srgbToLinear } from './color.js';
import { el } from './ui.js';

const $ = (id) => document.getElementById(id);

const RATIO = 2 / 3;             // 엽서 비율 (가로 / 세로)
const MAX_OUT_H = 3600;          // 저장 이미지 최대 세로 픽셀 (모바일 캔버스 한계 고려)
const FRAME_MS = 1000 / 30;      // 실시간 미리보기 목표 30fps
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const STORE_KEY = 'org.settings.v1';

const state = {
  view: 'home',
  kind: null,          // 'camera' | 'image' | 'video'
  source: null,        // HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
  srcW: 0, srcH: 0,
  crop: { x: 0, y: 0, w: 0, h: 0 },
  facing: 'environment',
  stream: null,
  objectUrl: null,
  resultUrl: null,
  resultBlob: null,
  filterId: 'pixel',
  params: {},
  filterState: {},
  raf: 0,
  lastFrame: 0,
  dirty: true,
  cameraToken: 0,
};

/* ---------------- 설정 저장 (설정값만, 이미지는 저장하지 않는다) ---------------- */

function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch { saved = {}; }
  for (const f of FILTERS) state.params[f.id] = f.sanitize(saved.params && saved.params[f.id]);
  if (FILTERS.some((f) => f.id === saved.filterId)) state.filterId = saved.filterId;
}

function saveSettings() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ filterId: state.filterId, params: state.params })); } catch { /* 저장 불가 환경은 무시 */ }
}

/* ---------------- 화면 전환 ---------------- */

function show(view) {
  state.view = view;
  for (const v of document.querySelectorAll('.view')) v.classList.toggle('is-active', v.id === `view-${view}`);
  if (view === 'home') startHero(); else stopHero();
  if (view === 'studio') { sizePreview(); startLoop(); } else stopLoop();
}

/* ---------------- 원본 장면과 2:3 크롭 ---------------- */

function setSource(kind, source, w, h) {
  state.kind = kind;
  state.source = source;
  state.srcW = w;
  state.srcH = h;
  state.filterState = { live: kind !== 'image', srcWidth: w };
  resetCrop();
  updateStudioChrome();
  state.dirty = true;
}

function resetCrop() {
  const { srcW, srcH } = state;
  let w, h;
  if (srcW / srcH > RATIO) { h = srcH; w = h * RATIO; } else { w = srcW; h = w / RATIO; }
  state.crop = { w, h, x: (srcW - w) / 2, y: (srcH - h) / 2 };
}

function panCrop(dx, dy) {
  const c = state.crop;
  c.x = Math.min(state.srcW - c.w, Math.max(0, c.x + dx));
  c.y = Math.min(state.srcH - c.h, Math.max(0, c.y + dy));
  state.dirty = true;
}

/** 전면 카메라 미리보기만 거울처럼 뒤집는다. 저장 이미지는 실제 방향으로 둔다. */
function mirrored(forExport) {
  return !forExport && state.kind === 'camera' && state.facing === 'user';
}

function makeDrawSource(forExport) {
  const { source, crop } = state;
  const mirror = mirrored(forExport);
  return (ctx, w, h) => {
    ctx.save();
    if (mirror) { ctx.translate(w, 0); ctx.scale(-1, 1); }
    ctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
    ctx.restore();
  };
}

/* ---------------- 미리보기 렌더링 ---------------- */

const preview = $('preview');
const pctx = preview.getContext('2d');

function sizePreview() {
  const frame = $('frame');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(frame.clientWidth * dpr));
  const h = Math.max(1, Math.round(frame.clientHeight * dpr));
  if (preview.width !== w || preview.height !== h) {
    preview.width = w; preview.height = h;
    state.dirty = true;
  }
}

function sourceReady() {
  const s = state.source;
  if (!s) return false;
  if (s instanceof HTMLVideoElement) return s.readyState >= 2 && s.videoWidth > 0;
  return true;
}

function renderPreview() {
  if (!sourceReady()) return;
  const f = getFilter(state.filterId);
  f.render(pctx, preview.width, preview.height, makeDrawSource(false), state.params[f.id], state.filterState);
}

function loop(t) {
  state.raf = requestAnimationFrame(loop);
  const live = state.kind === 'camera' || state.kind === 'video';
  if (live) {
    if (t - state.lastFrame < FRAME_MS) return;
    state.lastFrame = t;
    renderPreview();
  } else if (state.dirty) {
    renderPreview();
  }
  state.dirty = false;
}

function startLoop() {
  if (!state.raf) state.raf = requestAnimationFrame(loop);
}

function stopLoop() {
  cancelAnimationFrame(state.raf);
  state.raf = 0;
}

window.addEventListener('resize', () => { if (state.view === 'studio') sizePreview(); });

/* ---------------- 필터 선택 / 개인화 ---------------- */

function buildTabs() {
  const tabs = $('filter-tabs');
  tabs.replaceChildren();
  for (let i = 0; i < SLOT_COUNT; i++) {
    const f = FILTERS[i];
    if (!f) {
      tabs.append(el('button', { class: 'tab', type: 'button', disabled: true, 'aria-label': '추후 추가될 효과' },
        el('span', { class: 'num' }, String(i + 1).padStart(2, '0')),
        el('span', { class: 'name' }, 'SOON'),
        el('span', { class: 'ko' }, '추후 추가')));
      continue;
    }
    const b = el('button', { class: 'tab', type: 'button', role: 'tab', 'aria-selected': String(f.id === state.filterId) },
      el('span', { class: 'num' }, f.number),
      el('span', { class: 'name' }, f.name),
      el('span', { class: 'ko' }, f.ko));
    b.addEventListener('click', () => {
      state.filterId = f.id;
      saveSettings();
      buildTabs();
      buildPanel();
      state.dirty = true;
    });
    tabs.append(b);
  }
}

function buildPanel() {
  const root = $('panel');
  root.replaceChildren();
  const f = getFilter(state.filterId);
  f.panel(root, state.params[f.id], (next, opts = {}) => {
    state.params[f.id] = f.sanitize(next);
    saveSettings();
    state.dirty = true;
    if (!opts.keepPanel) buildPanel();
  });
}

/* ---------------- 카메라 ---------------- */

const video = $('video');

function showNotice(text) {
  $('notice-text').textContent = text;
  $('notice').hidden = false;
}

function hideNotice() {
  $('notice').hidden = true;
}

function stopCamera() {
  state.cameraToken++;
  if (state.stream) {
    for (const t of state.stream.getTracks()) t.stop();
    state.stream = null;
  }
  if (state.kind === 'camera') {
    video.pause();
    video.srcObject = null;
  }
}

async function startCamera() {
  stopMedia();
  state.kind = 'camera';
  state.source = null;
  updateStudioChrome();
  hideNotice();
  show('studio');

  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showNotice('이 브라우저에서는 카메라를 쓸 수 없어요.\nHTTPS 주소로 접속했는지 확인해 주세요.\n사진이나 영상을 선택해서 바라볼 수도 있어요.');
    return;
  }

  const token = ++state.cameraToken;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: state.facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    // 기다리는 사이 화면을 떠났다면 바로 해제한다.
    if (token !== state.cameraToken || state.view !== 'studio') {
      for (const t of stream.getTracks()) t.stop();
      return;
    }
    state.stream = stream;
    const settings = stream.getVideoTracks()[0]?.getSettings?.() || {};
    if (settings.facingMode === 'user' || settings.facingMode === 'environment') state.facing = settings.facingMode;
    video.srcObject = stream;
    await video.play().catch(() => {});
    await waitForVideo(video);
    if (token !== state.cameraToken) return;
    setSource('camera', video, video.videoWidth, video.videoHeight);
    refreshFlipButton();
  } catch (err) {
    if (token !== state.cameraToken) return;
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      showNotice('카메라 접근이 허용되지 않았어요.\n브라우저 설정에서 카메라를 허용하거나,\n사진이나 영상을 선택해서 바라볼 수 있어요.');
    } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      showNotice('사용할 수 있는 카메라를 찾지 못했어요.\n사진이나 영상을 선택해서 바라볼 수 있어요.');
    } else if (name === 'NotReadableError') {
      showNotice('다른 앱이 카메라를 쓰고 있어요.\n잠시 후 다시 시도하거나 사진을 선택해 주세요.');
    } else {
      showNotice('카메라를 시작하지 못했어요.\n사진이나 영상을 선택해서 바라볼 수 있어요.');
    }
  }
}

function waitForVideo(v) {
  if (v.readyState >= 2 && v.videoWidth) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { v.removeEventListener('loadeddata', done); resolve(); };
    v.addEventListener('loadeddata', done);
    setTimeout(done, 4000);
  });
}

async function refreshFlipButton() {
  let count = 0;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    count = devices.filter((d) => d.kind === 'videoinput').length;
  } catch { count = 0; }
  $('btn-flip').hidden = !(state.kind === 'camera' && count > 1);
}

// 앱을 백그라운드로 보내면 카메라를 끄고, 돌아오면 다시 켠다.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (state.kind === 'camera' && state.stream) { stopCamera(); state.resumeCamera = true; }
    if (state.kind === 'video') video.pause();
  } else if (state.resumeCamera && state.view === 'studio') {
    state.resumeCamera = false;
    startCamera();
  } else if (state.kind === 'video' && state.view === 'studio') {
    video.play().catch(() => {});
  }
});
window.addEventListener('pagehide', () => stopCamera());

/* ---------------- 사진 / 영상 업로드 (브라우저 안에서만 처리) ---------------- */

const fileInput = $('file-input');

function pickFile() {
  fileInput.value = '';
  fileInput.click();
}

function revokeObjectUrl() {
  if (state.objectUrl) { URL.revokeObjectURL(state.objectUrl); state.objectUrl = null; }
}

function stopMedia() {
  stopCamera();
  if (state.kind === 'video') {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  revokeObjectUrl();
  state.source = null;
  state.kind = null;
}

fileInput.addEventListener('change', async () => {
  const file = fileInput.files && fileInput.files[0];
  if (!file) return;
  const isImage = IMAGE_TYPES.includes(file.type);
  const isVideo = VIDEO_TYPES.includes(file.type);
  if (!isImage && !isVideo) {
    alertInStudio('JPG, PNG, WebP 사진이나 MP4, WebM 영상을 선택해 주세요.');
    return;
  }
  if ((isImage && file.size > MAX_IMAGE_BYTES) || (isVideo && file.size > MAX_VIDEO_BYTES)) {
    alertInStudio('파일이 너무 커요. 더 작은 파일을 선택해 주세요.');
    return;
  }

  stopMedia();
  hideNotice();
  const url = URL.createObjectURL(file);
  state.objectUrl = url;
  show('studio');

  try {
    if (isImage) {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      if (state.objectUrl !== url) return;
      setSource('image', img, img.naturalWidth, img.naturalHeight);
    } else {
      video.srcObject = null;
      video.src = url;
      video.loop = true;
      video.muted = true;
      await video.play().catch(() => {});
      await waitForVideo(video);
      if (state.objectUrl !== url) return;
      if (!video.videoWidth) throw new Error('video');
      setSource('video', video, video.videoWidth, video.videoHeight);
    }
  } catch {
    stopMedia();
    updateStudioChrome();
    showNotice('파일을 열지 못했어요.\n다른 사진이나 영상을 선택해 주세요.');
  }
});

function alertInStudio(text) {
  if (state.view !== 'studio') { stopMedia(); updateStudioChrome(); show('studio'); }
  showNotice(text);
}

/* ---------------- 위치 조절 (사진·영상의 크롭 이동) ---------------- */

(() => {
  const frame = $('frame');
  let last = null;
  frame.addEventListener('pointerdown', (e) => {
    if (state.kind !== 'image' && state.kind !== 'video') return;
    last = { x: e.clientX, y: e.clientY };
    frame.setPointerCapture(e.pointerId);
  });
  frame.addEventListener('pointermove', (e) => {
    if (!last) return;
    const scale = state.crop.w / frame.clientWidth;
    panCrop(-(e.clientX - last.x) * scale, -(e.clientY - last.y) * scale);
    last = { x: e.clientX, y: e.clientY };
  });
  const end = () => { last = null; };
  frame.addEventListener('pointerup', end);
  frame.addEventListener('pointercancel', end);
  frame.addEventListener('dblclick', () => { if (state.source && state.kind !== 'camera') { resetCrop(); state.dirty = true; } });
})();

function updateStudioChrome() {
  const k = state.kind;
  $('studio-source').textContent = k === 'camera' ? 'CAMERA' : k === 'video' ? 'VIDEO' : k === 'image' ? 'PHOTO' : 'SCENE';
  $('studio-live').hidden = !(k === 'camera' || k === 'video');
  if (k !== 'camera') $('btn-flip').hidden = true;
  $('frame').classList.toggle('draggable', k === 'image' || k === 'video');
  $('btn-shutter').disabled = !state.source;
}

/* ---------------- 기록 (촬영) 과 결과물 ---------------- */

function outputSize() {
  let h = Math.round(Math.min(state.crop.h, MAX_OUT_H));
  let w = Math.round(h * RATIO);
  if (w < 1 || h < 1) { w = 2; h = 3; }
  return { w, h };
}

async function capture() {
  if (!sourceReady()) return;
  const f = getFilter(state.filterId);
  const params = state.params[f.id];

  // 지금 장면을 2:3 원본 정지 이미지로 고정한다 (원본은 이 기기 메모리에만 있다).
  const { w, h } = outputSize();
  const still = document.createElement('canvas');
  still.width = w; still.height = h;
  makeDrawSource(true)(still.getContext('2d'), w, h);

  // 실시간 미리보기에서 부드럽게 섞던 상태 대신, 이 순간의 장면으로 다시 계산한다.
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const drawStill = (ctx, dw, dh) => ctx.drawImage(still, 0, 0, w, h, 0, 0, dw, dh);
  f.render(out.getContext('2d'), w, h, drawStill, params, { live: false, srcWidth: w });

  const wasLive = state.kind === 'camera' || state.kind === 'video';
  stopMedia();
  // 다시 조정할 수 있도록 정지 이미지를 원본으로 둔다.
  setSource('image', still, w, h);

  state.resultMeta = f.label(params);
  state.resultCanvas = out;
  await showResult();
  if (wasLive) history.replaceState({ view: 'result' }, '');
}

async function showResult() {
  const fmt = currentFormat();
  const blob = await canvasToBlob(state.resultCanvas, fmt);
  if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
  state.resultBlob = blob;
  state.resultUrl = URL.createObjectURL(blob);
  $('result-img').src = state.resultUrl;
  $('result-meta').textContent = state.resultMeta;
  show('result');
}

function currentFormat() {
  const checked = document.querySelector('input[name="fmt"]:checked');
  return checked && checked.value === 'jpg' ? 'jpg' : 'png';
}

function canvasToBlob(canvas, fmt) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), fmt === 'jpg' ? 'image/jpeg' : 'image/png', 0.92);
  });
}

function fileName(fmt) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `ORG-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${fmt}`;
}

async function saveResult() {
  const fmt = currentFormat();
  const blob = await canvasToBlob(state.resultCanvas, fmt);
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: fileName(fmt) });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function clearResult() {
  if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
  state.resultUrl = null;
  state.resultBlob = null;
  state.resultCanvas = null;
  $('result-img').removeAttribute('src');
}

/* ---------------- 메인 화면의 작은 픽셀 그림 ---------------- */

let heroTimer = 0;
function startHero() {
  const c = $('hero-canvas');
  const ctx = c.getContext('2d');
  const cols = 7, rows = 11;
  const t0 = performance.now();
  const draw = () => {
    const t = (performance.now() - t0) / 1000;
    const lin = new Float32Array(cols * rows * 3);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const v = 0.5 + 0.5 * Math.sin(x * 0.7 + t * 0.35) * Math.cos(y * 0.45 - t * 0.22);
        const i = (y * cols + x) * 3;
        const g = srgbToLinear(Math.round(40 + v * 200));
        lin[i] = g; lin[i + 1] = g; lin[i + 2] = g;
      }
    }
    const rgb = mapToPalette(lin, ['#4E5A4D', '#B8A58C', '#E4DACB']);
    const img = ctx.createImageData(cols, rows);
    for (let i = 0; i < cols * rows; i++) {
      img.data[i * 4] = rgb[i * 3]; img.data[i * 4 + 1] = rgb[i * 3 + 1]; img.data[i * 4 + 2] = rgb[i * 3 + 2]; img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  };
  draw();
  clearInterval(heroTimer);
  heroTimer = setInterval(draw, 900);
}
function stopHero() { clearInterval(heroTimer); heroTimer = 0; }

/* ---------------- 버튼 연결 ---------------- */

function goHome() {
  stopMedia();
  clearResult();
  hideNotice();
  show('home');
}

$('btn-camera').addEventListener('click', () => { history.pushState({ view: 'studio' }, ''); startCamera(); });
$('btn-pick').addEventListener('click', () => { history.pushState({ view: 'studio' }, ''); pickFile(); });
$('btn-back').addEventListener('click', () => history.back());
$('btn-gallery').addEventListener('click', pickFile);
$('notice-pick').addEventListener('click', pickFile);
$('btn-flip').addEventListener('click', () => {
  state.facing = state.facing === 'user' ? 'environment' : 'user';
  startCamera();
});
$('btn-shutter').addEventListener('click', () => { capture().catch(() => {}); });
$('btn-save').addEventListener('click', () => { saveResult().catch(() => {}); });
$('btn-edit').addEventListener('click', () => { clearResult(); show('studio'); });
$('btn-again').addEventListener('click', () => history.back());
for (const r of document.querySelectorAll('input[name="fmt"]')) {
  r.addEventListener('change', () => { if (state.resultCanvas) showResult().catch(() => {}); });
}

// 브라우저 뒤로가기는 언제나 메인으로 돌아가며 카메라와 파일을 정리한다.
window.addEventListener('popstate', () => goHome());

/* ---------------- 시작 ---------------- */

loadSettings();
buildTabs();
buildPanel();
updateStudioChrome();
history.replaceState({ view: 'home' }, '');
show('home');

// 오프라인에서도 열리도록 서비스 워커 등록 (같은 출처 파일만 캐시)
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

