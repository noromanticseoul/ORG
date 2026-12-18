// 원본 장면을 작은 크기로 품질 좋게 축소한다.
// drawImage 한 번으로 크게 줄이면 브라우저에 따라 앨리어싱이 생기므로
// 목표 크기의 2^k 배 크기에서 시작해 절반씩 줄여 나간다.

const pool = new Map();

function scratch(key, w, h) {
  let c = pool.get(key);
  if (!c) {
    c = document.createElement('canvas');
    pool.set(key, c);
  }
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return c;
}

/**
 * @param {(ctx: CanvasRenderingContext2D, w: number, h: number) => void} drawSource
 * @returns {ImageData}
 */
export function sampleSource(drawSource, w, h, srcWidth = 1024) {
  let k = 0;
  while (w * Math.pow(2, k + 1) <= Math.min(srcWidth, 1024)) k++;
  let cw = w * Math.pow(2, k), ch = h * Math.pow(2, k);

  let cur = scratch('s0', cw, ch);
  let ctx = cur.getContext('2d', { willReadFrequently: k === 0 });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, cw, ch);
  drawSource(ctx, cw, ch);

  let i = 1;
  while (cw > w) {
    const nw = cw / 2, nh = ch / 2;
    const next = scratch('s' + i, nw, nh);
    const nctx = next.getContext('2d', { willReadFrequently: nw === w });
    nctx.imageSmoothingEnabled = true;
    nctx.imageSmoothingQuality = 'high';
    nctx.clearRect(0, 0, nw, nh);
    nctx.drawImage(cur, 0, 0, cw, ch, 0, 0, nw, nh);
    cur = next; ctx = nctx; cw = nw; ch = nh; i++;
  }
  return ctx.getImageData(0, 0, w, h);
}

export { scratch };
