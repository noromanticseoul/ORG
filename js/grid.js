// 픽셀 계열 필터가 함께 쓰는 칸 단위 계산
import { srgbToLinear } from './color.js';

/** 각 칸(sub×sub 샘플)의 평균 색을 선형광으로 구한다. 반환: [r,g,b, r,g,b, ...] */
export function blockAverages(img, cols, rows, sub) {
  const out = new Float32Array(cols * rows * 3);
  const d = img.data, w = img.width;
  const n = sub * sub;
  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      let r = 0, g = 0, b = 0;
      for (let y = by * sub; y < (by + 1) * sub; y++) {
        let p = (y * w + bx * sub) * 4;
        for (let x = 0; x < sub; x++, p += 4) {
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

/** 실시간 입력일 때 이전 프레임 값과 부드럽게 섞어 깜빡임을 줄인다. */
export function smoothLive(state, key, values, amount = 0.35) {
  if (!state.live) return values;
  const prev = state[key];
  if (prev && prev.length === values.length) {
    for (let i = 0; i < values.length; i++) prev[i] += (values[i] - prev[i]) * amount;
    return prev;
  }
  state[key] = values;
  return values;
}
