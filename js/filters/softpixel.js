// 03 픽셀 블러: 픽셀 단위로 나눈 색을 블러로 표현하는 세 가지 스타일
//   tile — 네모난 칸 안에 그 영역의 장면이 흐릿하게 담긴다 (칸 사이는 종이 여백)
//   dot  — 칸 색으로 흐릿한 동그라미를 그린다
//   seam — 칸마다 블러를 넣어 칸과 칸의 경계 색감이 드러난다
import { sampleSource, scratch } from '../sample.js';
import { blockAverages, smoothLive } from '../grid.js';
import { linearToSrgb } from '../color.js';
import { gaussianApprox } from './blur.js';
import { rowsFor } from './pixel.js';
import { el, segmented } from '../ui.js';

const PAPER = [243, 241, 236];

const STYLES = [
  { value: 'tile', text: '타일', label: 'TILE', hint: '네모난 칸마다 그 자리의 장면이 흐릿하게 담겨요. 칸 사이에는 여백이 남아요.' },
  { value: 'dot', text: '점', label: 'DOT', hint: '칸의 색으로 흐릿한 동그라미를 그려요. 밝은 곳일수록 동그라미가 커져요.' },
  { value: 'seam', text: '경계', label: 'SEAM', hint: '칸마다 블러를 넣어, 칸과 칸이 만나는 경계의 색감이 번지듯 드러나요.' },
];

const mix = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
const rgba = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;

/** 선형광 평균 -> sRGB 색 배열과 밝기(0~1) */
function cellColors(lin) {
  const n = lin.length / 3;
  const colors = new Array(n), lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = lin[i * 3], g = lin[i * 3 + 1], b = lin[i * 3 + 2];
    colors[i] = [linearToSrgb(r), linearToSrgb(g), linearToSrgb(b)];
    lum[i] = Math.cbrt(0.2126 * r + 0.7152 * g + 0.0722 * b); // 지각 밝기 근사
  }
  return { colors, lum };
}

/* ---------- tile ---------- */

const TILE_SUB = 10;

/** 칸 안에서만 번지는 블러 (이웃 칸 색이 섞이지 않는다) */
function blurInsideCells(data, w, cols, rows, sub, r, passes) {
  const tmp = new Float32Array(sub);
  for (let pass = 0; pass < passes; pass++) {
    for (const horizontal of [true, false]) {
      for (let cy = 0; cy < rows; cy++) {
        for (let cx = 0; cx < cols; cx++) {
          for (let line = 0; line < sub; line++) {
            for (let c = 0; c < 3; c++) {
              const at = (i) => {
                const x = cx * sub + (horizontal ? i : line);
                const y = cy * sub + (horizontal ? line : i);
                return (y * w + x) * 4 + c;
              };
              for (let i = 0; i < sub; i++) {
                let acc = 0;
                for (let k = -r; k <= r; k++) acc += data[at(Math.min(sub - 1, Math.max(0, i + k)))];
                tmp[i] = acc / (2 * r + 1);
              }
              for (let i = 0; i < sub; i++) data[at(i)] = tmp[i];
            }
          }
        }
      }
    }
  }
}

function renderTile(ctx, W, H, drawSource, cols, rows, state) {
  const sw = cols * TILE_SUB, sh = rows * TILE_SUB;
  const img = sampleSource(drawSource, sw, sh, state.srcWidth);
  // 이전 프레임 상태는 그대로 두고 복사본에 블러를 넣는다.
  const values = Float32Array.from(smoothLive(state, 'tilePrev', Float32Array.from(img.data)));
  blurInsideCells(values, sw, cols, rows, TILE_SUB, 2, 2);
  for (let i = 0; i < img.data.length; i++) img.data[i] = values[i];

  const work = scratch('soft-tile', sw, sh);
  work.getContext('2d').putImageData(img, 0, 0);

  ctx.fillStyle = rgba(PAPER);
  ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const gap = Math.max(1, Math.round((W / cols) * 0.14));
  for (let y = 0; y < rows; y++) {
    const y0 = Math.round(y * H / rows), y1 = Math.round((y + 1) * H / rows);
    for (let x = 0; x < cols; x++) {
      const x0 = Math.round(x * W / cols), x1 = Math.round((x + 1) * W / cols);
      // 소스를 살짝 안쪽에서 잘라 이웃 칸 색이 번져 들어오지 않게 한다.
      ctx.drawImage(work, x * TILE_SUB + 0.5, y * TILE_SUB + 0.5, TILE_SUB - 1, TILE_SUB - 1,
        x0 + gap / 2, y0 + gap / 2, x1 - x0 - gap, y1 - y0 - gap);
    }
  }
}

/* ---------- dot ---------- */

function renderDot(ctx, W, H, drawSource, cols, rows, state) {
  const sub = 8;
  const img = sampleSource(drawSource, cols * sub, rows * sub, state.srcWidth);
  const lin = smoothLive(state, 'dotPrev', blockAverages(img, cols, rows, sub));
  const { colors, lum } = cellColors(lin);

  // 바탕: 칸 색을 아주 부드럽게 이어 붙인 뒤 조금 가라앉힌다.
  const field = scratch('soft-dot-field', cols, rows);
  const fctx = field.getContext('2d');
  const fimg = fctx.createImageData(cols, rows);
  colors.forEach((c, i) => {
    fimg.data[i * 4] = c[0] * 0.78; fimg.data[i * 4 + 1] = c[1] * 0.78; fimg.data[i * 4 + 2] = c[2] * 0.8; fimg.data[i * 4 + 3] = 255;
  });
  fctx.putImageData(fimg, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(field, 0, 0, cols, rows, 0, 0, W, H);

  const cw = W / cols, ch = H / rows, cell = Math.min(cw, ch);
  const dot = (cx, cy, radius, c) => {
    const lit = [mix(c[0], 255, 0.18), mix(c[1], 255, 0.18), mix(c[2], 255, 0.18)];
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    g.addColorStop(0, rgba(lit, 0.95));
    g.addColorStop(0.45, rgba(lit, 0.85));
    g.addColorStop(1, rgba(lit, 0));
    ctx.fillStyle = g;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  };

  // 칸 사이 작은 점: 주변 네 칸 색의 평균
  for (let y = 1; y < rows; y++) {
    for (let x = 1; x < cols; x++) {
      const ids = [(y - 1) * cols + x - 1, (y - 1) * cols + x, y * cols + x - 1, y * cols + x];
      const c = [0, 1, 2].map((k) => ids.reduce((s, i) => s + colors[i][k], 0) / 4);
      const l = ids.reduce((s, i) => s + lum[i], 0) / 4;
      dot(x * cw, y * ch, cell * (0.12 + 0.1 * l), c);
    }
  }
  // 칸마다 큰 점: 밝을수록 크게
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      dot((x + 0.5) * cw, (y + 0.5) * ch, cell * (0.3 + 0.24 * lum[i]), colors[i]);
    }
  }
}

/* ---------- seam ---------- */

const SEAM_P = 16; // 작업 해상도에서 칸 하나의 크기

function renderSeam(ctx, W, H, drawSource, cols, rows, state) {
  const sub = 8;
  const img = sampleSource(drawSource, cols * sub, rows * sub, state.srcWidth);
  const lin = smoothLive(state, 'seamPrev', blockAverages(img, cols, rows, sub));
  // 경계 색 보간은 선형광에서 한다 (중간색이 탁해지지 않도록)
  const cellLin = (x, y) => {
    const cx = Math.max(0, Math.min(cols - 1, x)), cy = Math.max(0, Math.min(rows - 1, y));
    const o = (cy * cols + cx) * 3;
    return [lin[o], lin[o + 1], lin[o + 2]];
  };

  const ww = cols * SEAM_P, wh = rows * SEAM_P;
  const work = scratch('soft-seam', ww, wh);
  const wctx = work.getContext('2d');
  const out = wctx.createImageData(ww, wh);
  const d = out.data;

  for (let y = 0; y < wh; y++) {
    const fy = (y + 0.5) / SEAM_P;
    const cy = Math.floor(fy), v = fy - cy;
    const gy = fy - 0.5, gy0 = Math.floor(gy), ty = gy - gy0;
    for (let x = 0; x < ww; x++) {
      const fx = (x + 0.5) / SEAM_P;
      const cx = Math.floor(fx), u = fx - cx;
      const gx = fx - 0.5, gx0 = Math.floor(gx), tx = gx - gx0;

      // 칸 중심을 잇는 부드러운 색 (이웃 칸과 섞인 경계 색)
      const a = cellLin(gx0, gy0), b = cellLin(gx0 + 1, gy0), c = cellLin(gx0, gy0 + 1), e = cellLin(gx0 + 1, gy0 + 1);
      const base = cellLin(cx, cy);
      // 경계까지의 거리: 0(경계) ~ 0.5(중심)
      const edge = Math.min(u, 1 - u, v, 1 - v);
      // 경계 쪽으로 갈수록 색이 짙어지는 완만한 곡선
      const w = Math.pow(1 - edge * 2, 2.4);
      const p = (y * ww + x) * 4;
      for (let k = 0; k < 3; k++) {
        const seamCol = mix(mix(a[k], b[k], tx), mix(c[k], e[k], tx), ty) * 0.9;   // 경계: 이웃 칸과 섞인 색을 진하게
        const centerCol = mix(base[k], 1, 0.5);                                     // 중심: 종이처럼 밝게 풀어준다
        d[p + k] = linearToSrgb(mix(centerCol, seamCol, w));
      }
      d[p + 3] = 255;
    }
  }
  gaussianApprox(out, 2);
  wctx.putImageData(out, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(work, 0, 0, ww, wh, 0, 0, W, H);
}

export default {
  id: 'soft',
  number: '03',
  name: 'SOFT',
  ko: '픽셀 블러',

  defaults() {
    return { style: 'tile', cols: 7 };
  },

  sanitize(p) {
    const d = this.defaults();
    if (!p || typeof p !== 'object') return d;
    return {
      style: STYLES.some((s) => s.value === p.style) ? p.style : d.style,
      cols: Number.isInteger(p.cols) && p.cols >= 3 && p.cols <= 64 ? p.cols : d.cols,
    };
  },

  label(p) {
    return `SOFT PIXEL · ${STYLES.find((s) => s.value === p.style).label}`;
  },

  render(ctx, W, H, drawSource, p, state) {
    const cols = p.cols, rows = rowsFor(cols);
    if (p.style === 'dot') renderDot(ctx, W, H, drawSource, cols, rows, state);
    else if (p.style === 'seam') renderSeam(ctx, W, H, drawSource, cols, rows, state);
    else renderTile(ctx, W, H, drawSource, cols, rows, state);
  },

  panel(root, p, update) {
    const style = STYLES.find((s) => s.value === p.style);
    root.append(
      el('div', { class: 'row' },
        el('span', { class: 'label' }, 'STYLE'),
        segmented(STYLES.map(({ value, text }) => ({ value, text })), p.style, (s) => update({ ...p, style: s })),
        el('span', { class: 'spacer' }),
        el('span', { class: 'label' }, `${p.cols} × ${rowsFor(p.cols)}`)),
      el('div', { class: 'row' }, el('p', { class: 'hint' }, style.hint)),
    );
  },
};

