import { sampleSource, scratch } from '../sample.js';
import { el } from '../ui.js';

// 단계별 Gaussian 표준편차(출력 너비 대비 비율).
// 같은 간격이 아니라, 단계마다 체감 차이가 나도록 대략 두 배씩 커진다.
// 너비 비율로 정하기 때문에 기기 해상도가 달라도 같은 강도로 보인다.
export const LEVELS = [
  { sigma: 0.02, text: '형태를 짐작할 수 있지만 디테일은 사라져요.' },
  { sigma: 0.045, text: '외곽선과 세부 정보가 상당 부분 흐려져요.' },
  { sigma: 0.085, text: '형태보다 전체적인 색과 구도가 남아요.' },
  { sigma: 0.15, text: '큰 색 덩어리 위주로 보여요.' },
  { sigma: 0.3, text: '거의 하나의 색처럼 보일 만큼 흐려져요.' },
];

const BOX_R = 3;                                    // 상자 블러 반경
const BOX_SIGMA = Math.sqrt(BOX_R * (BOX_R + 1));   // 상자 블러 3회 ≈ Gaussian 의 σ

/** 분리형 상자 블러를 3번 반복해 Gaussian 을 근사한다 (가장자리는 늘려 채움). */
function gaussianApprox(img) {
  const { width: w, height: h, data } = img;
  let a = new Float32Array(w * h * 4);
  let b = new Float32Array(w * h * 4);
  for (let i = 0; i < data.length; i++) a[i] = data[i];
  const norm = 1 / (2 * BOX_R + 1);

  const pass = (src, dst, horizontal) => {
    const len = horizontal ? w : h, lines = horizontal ? h : w;
    const step = horizontal ? 4 : w * 4;
    for (let line = 0; line < lines; line++) {
      const base = horizontal ? line * w * 4 : line * 4;
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let k = -BOX_R; k <= BOX_R; k++) {
          const idx = Math.min(len - 1, Math.max(0, k));
          acc += src[base + idx * step + c];
        }
        for (let i = 0; i < len; i++) {
          dst[base + i * step + c] = acc * norm;
          const out = Math.max(0, i - BOX_R);
          const inn = Math.min(len - 1, i + BOX_R + 1);
          acc += src[base + inn * step + c] - src[base + out * step + c];
        }
      }
    }
  };

  for (let n = 0; n < 3; n++) {
    pass(a, b, true);
    pass(b, a, false);
  }
  for (let i = 0; i < data.length; i += 4) {
    data[i] = a[i]; data[i + 1] = a[i + 1]; data[i + 2] = a[i + 2]; data[i + 3] = 255;
  }
  return img;
}

export default {
  id: 'blur',
  number: '02',
  name: 'BLUR',
  ko: '블러화',

  defaults() {
    return { level: 1 };
  },

  sanitize(p) {
    const level = p && Number.isInteger(p.level) && p.level >= 1 && p.level <= LEVELS.length ? p.level : 1;
    return { level };
  },

  label(p) {
    return `BLUR · LEVEL ${p.level}`;
  },

  render(ctx, W, H, drawSource, p, state) {
    const { sigma } = LEVELS[p.level - 1];
    // 작은 작업 캔버스에서 블러를 계산한다. 작업 크기에서 σ 가 BOX_SIGMA 가 되도록 크기를 정한다.
    const ww = Math.max(12, Math.min(320, Math.round(BOX_SIGMA / sigma)));
    const wh = Math.round(ww * 1.5);
    const img = gaussianApprox(sampleSource(drawSource, ww, wh, state.srcWidth));

    const work = scratch('blur-work', ww, wh);
    work.getContext('2d').putImageData(img, 0, 0);

    // 아주 작은 크기에서 한 번에 키우면 격자 무늬가 보일 수 있어 두 단계로 확대한다.
    let src = work, sw = ww, sh = wh;
    if (W / ww > 6) {
      const mw = ww * 4, mh = wh * 4;
      const mid = scratch('blur-mid', mw, mh);
      const mctx = mid.getContext('2d');
      mctx.imageSmoothingEnabled = true;
      mctx.imageSmoothingQuality = 'high';
      mctx.drawImage(work, 0, 0, mw, mh);
      src = mid; sw = mw; sh = mh;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, sw, sh, 0, 0, W, H);
  },

  panel(root, p, update) {
    const levels = el('div', { class: 'levels', role: 'group', 'aria-label': '블러 강도' });
    LEVELS.forEach((_, i) => {
      const n = i + 1;
      const b = el('button', { type: 'button', 'aria-pressed': String(n === p.level), 'aria-label': `강도 ${n}` }, String(n));
      b.addEventListener('click', () => update({ ...p, level: n }));
      levels.append(b);
    });
    root.append(
      el('div', { class: 'row' }, el('span', { class: 'label' }, `LEVEL ${p.level}`), levels),
      el('div', { class: 'row' }, el('p', { class: 'hint' }, LEVELS[p.level - 1].text)),
    );
  },
};
