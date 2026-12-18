import { sampleSource } from '../sample.js';
import { srgbToLinear, linearToSrgb, linearRgbToLab, hexToLab, hexToRgb, deltaE2 } from '../color.js';
import { el, segmented } from '../ui.js';

const SUB = 8; // 칸 하나를 8×8 샘플로 평균낸다
// 팔레트 색은 보통 채도가 낮아서, 색차를 그대로 쓰면 장면의 색조만으로 결정되어 한 색으로 몰린다.
// 명암 구조가 살아 있도록 밝기 차이에 더 큰 비중을 둔다.
const CHROMA_WEIGHT = 0.3;

export const DEFAULT_PALETTE = ['#B8A58C', '#697A68', '#C7B7A5'];

/** 세로 칸 수: 2:3 비율에 맞춰 자동 계산 (7 → 10.5 → 11) */
export function rowsFor(cols) {
  return Math.round(cols * 3 / 2);
}

/** 각 칸의 평균 색(선형광)을 구한다 */
function blockAverages(img, cols, rows) {
  const out = new Float32Array(cols * rows * 3);
  const d = img.data, w = img.width;
  const n = SUB * SUB;
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      let r = 0, g = 0, b = 0;
      for (let y = by * SUB; y < (by + 1) * SUB; y++) {
        let p = (y * w + bx * SUB) * 4;
        for (let x = 0; x < SUB; x++, p += 4) {
          r += srgbToLinear(d[p]);
          g += srgbToLinear(d[p + 1]);
          b += srgbToLinear(d[p + 2]);
        }
      }
      const o = (by * cols + bx) * 3;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n;
    }
  }
  return out;
}

/**
 * 세 가지 선택 색 중 가장 가까운 색으로 각 칸을 치환한다.
 * 장면의 밝기 범위를 팔레트의 밝기 범위로 먼저 맞춰서,
 * 밝은 부분은 밝은 색으로, 어두운 부분은 어두운 색으로 가도록 한다.
 * 거리 비교는 CIELAB Delta E(CIE76)를 쓰되, 밝기 차이에 비중을 더 둔다.
 */
export function mapToPalette(lin, palette) {
  const pal = palette.map(hexToLab);
  const palRgb = palette.map((h) => hexToRgb(h) || [0, 0, 0]);
  const count = lin.length / 3;
  const labs = new Array(count);
  let minL = Infinity, maxL = -Infinity;
  for (let i = 0; i < count; i++) {
    const lab = linearRgbToLab(lin[i * 3], lin[i * 3 + 1], lin[i * 3 + 2]);
    labs[i] = lab;
    if (lab[0] < minL) minL = lab[0];
    if (lab[0] > maxL) maxL = lab[0];
  }
  let pMin = Infinity, pMax = -Infinity;
  for (const p of pal) { pMin = Math.min(pMin, p[0]); pMax = Math.max(pMax, p[0]); }

  const span = maxL - minL;
  const out = new Uint8ClampedArray(count * 3);
  for (let i = 0; i < count; i++) {
    const lab = labs[i].slice();
    if (span > 1 && pMax - pMin > 1) lab[0] = pMin + (lab[0] - minL) / span * (pMax - pMin);
    let best = 0, bestD = Infinity;
    for (let k = 0; k < pal.length; k++) {
      const dd = deltaE2(lab, pal[k], CHROMA_WEIGHT);
      if (dd < bestD) { bestD = dd; best = k; }
    }
    out[i * 3] = palRgb[best][0];
    out[i * 3 + 1] = palRgb[best][1];
    out[i * 3 + 2] = palRgb[best][2];
  }
  return out;
}

export default {
  id: 'pixel',
  number: '01',
  name: 'PIXEL',
  ko: '픽셀화',

  defaults() {
    return { cols: 7, mode: 'default', palette: DEFAULT_PALETTE.slice() };
  },

  sanitize(p) {
    const d = this.defaults();
    if (!p || typeof p !== 'object') return d;
    const palette = Array.isArray(p.palette) && p.palette.length === 3 && p.palette.every((h) => hexToRgb(h))
      ? p.palette.map((h) => String(h).toUpperCase()) : d.palette;
    const cols = Number.isInteger(p.cols) && p.cols >= 3 && p.cols <= 64 ? p.cols : d.cols;
    return { cols, mode: p.mode === 'custom' ? 'custom' : 'default', palette };
  },

  label(p) {
    return `PIXEL · ${p.mode === 'custom' ? 'CUSTOM' : 'DEFAULT'}`;
  },

  /**
   * @param {CanvasRenderingContext2D} ctx 출력 대상
   * @param {number} W @param {number} H 출력 크기
   * @param {Function} drawSource (ctx, w, h) => 원본 장면을 그린다
   * @param {object} p 필터 설정
   * @param {object} state 같은 장면 동안 유지되는 상태 (live: 실시간 여부)
   */
  render(ctx, W, H, drawSource, p, state) {
    const cols = p.cols, rows = rowsFor(cols);
    const img = sampleSource(drawSource, cols * SUB, rows * SUB, state.srcWidth);
    let lin = blockAverages(img, cols, rows);

    // 실시간 카메라에서는 칸 색이 깜빡이지 않도록 이전 프레임과 부드럽게 섞는다.
    if (state.live) {
      const prev = state.pixelPrev;
      if (prev && prev.length === lin.length) {
        for (let i = 0; i < lin.length; i++) prev[i] += (lin[i] - prev[i]) * 0.35;
        lin = prev;
      } else {
        state.pixelPrev = lin;
      }
    }

    let rgb;
    if (p.mode === 'custom') {
      rgb = mapToPalette(lin, p.palette);
    } else {
      rgb = new Uint8ClampedArray(lin.length);
      for (let i = 0; i < lin.length; i++) rgb[i] = linearToSrgb(lin[i]);
    }

    // Nearest Neighbor 확대: 칸 경계를 정수 좌표로 잡아 네모 칸이 또렷하게 보이도록 한다.
    for (let y = 0; y < rows; y++) {
      const y0 = Math.round(y * H / rows), y1 = Math.round((y + 1) * H / rows);
      for (let x = 0; x < cols; x++) {
        const x0 = Math.round(x * W / cols), x1 = Math.round((x + 1) * W / cols);
        const o = (y * cols + x) * 3;
        ctx.fillStyle = `rgb(${rgb[o]},${rgb[o + 1]},${rgb[o + 2]})`;
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
  },

  /** 개인화 패널 */
  panel(root, p, update) {
    const rows = rowsFor(p.cols);
    root.append(
      el('div', { class: 'row' },
        el('span', { class: 'label' }, 'PIXEL'),
        segmented([
          { value: 'default', text: '기본' },
          { value: 'custom', text: '개인화' },
        ], p.mode, (mode) => update({ ...p, mode })),
        el('span', { class: 'spacer' }),
        el('span', { class: 'label' }, `${p.cols} × ${rows}`),
      ),
    );

    if (p.mode === 'default') {
      root.append(el('div', { class: 'row' },
        el('p', { class: 'hint' }, `가로 ${p.cols}칸, 세로는 2:3 비율에 맞춰 ${rows}칸. 각 칸은 그 영역의 평균 색을 담아요.`)));
      return;
    }

    const codes = [];
    const swatches = p.palette.map((hex, i) => {
      const code = el('code', {}, hex);
      codes.push(code);
      const input = el('input', { type: 'color', value: hex.toLowerCase(), 'aria-label': `COLOR ${i + 1}` });
      input.addEventListener('input', () => {
        const palette = p.palette.slice();
        palette[i] = input.value.toUpperCase();
        code.textContent = palette[i];
        p = { ...p, palette };
        update(p, { keepPanel: true });
      });
      return el('label', { class: 'swatch' }, input, code);
    });

    const reset = el('button', { type: 'button', class: 'btn small btn-ghost' }, '초기화');
    reset.addEventListener('click', () => update({ ...p, palette: DEFAULT_PALETTE.slice() }));

    root.append(
      el('div', { class: 'row' }, el('div', { class: 'swatches' }, ...swatches), el('span', { class: 'spacer' }), reset),
      el('div', { class: 'row' }, el('p', { class: 'hint' }, '고른 세 가지 색으로 장면의 픽셀 색을 다시 구성해요. 밝은 곳은 밝은 색, 어두운 곳은 어두운 색으로 바뀌어요.')),
    );
  },
};
