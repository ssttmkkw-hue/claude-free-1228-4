/** 图案表与普通图片互换：导入外部画好的像素画，或导出去修改。 */
import { DEFAULT_PALETTE } from './hw';

const SIDE = 128;

/** 图案表只有 128×128，更大的图片等比缩小 */
export function fitImage(w: number, h: number) {
  const k = Math.min(1, SIDE / w, SIDE / h);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** 最接近的颜色编号。0 号墨黑在图案里表示透明，所以最像它的颜色改用 15 号锅底灰，免得黑色描边消失或变成彩色 */
export function nearestColor(r: number, g: number, b: number): number {
  let best = 0, bd = Infinity;
  for (let i = 0; i < 16; i++) {
    const [x, y, z] = DEFAULT_PALETTE.subarray(i * 3, i * 3 + 3);
    const d = (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best || 15;
}

/** 把 RGBA 图片放进图案表，左上角对齐第 first 个图案。返回新的图案表；cut 表示有一部分放不下 */
export function placeImage(tiles: Uint8Array, first: number, rgba: Uint8ClampedArray, w: number, h: number): { tiles: Uint8Array; cut: boolean } {
  const out = tiles.slice();
  const x0 = (first & 15) * 8, y0 = (first >> 4) * 8;
  const known = new Map<number, number>();
  for (let y = 0; y < h && y0 + y < SIDE; y++) for (let x = 0; x < w && x0 + x < SIDE; x++) {
    const i = (y * w + x) * 4;
    const [r, g, b, a] = rgba.subarray(i, i + 4);
    const key = (r << 16) | (g << 8) | b;
    let c = 0;
    if (a >= 128) {
      c = known.get(key) ?? nearestColor(r, g, b);
      known.set(key, c);
    }
    const px = x0 + x, py = y0 + y;
    const o = ((py >> 3) * 16 + (px >> 3)) * 32 + (py & 7) * 4 + ((px & 7) >> 1);
    out[o] = px & 1 ? (out[o] & 0xf0) | c : (out[o] & 15) | (c << 4);
  }
  return { tiles: out, cut: x0 + w > SIDE || y0 + h > SIDE };
}

/** 整张图案表的 128×128 RGBA 画面，颜色 0 为透明 */
export function sheetPixels(tiles: Uint8Array) {
  const px = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    const b = tiles[((y >> 3) * 16 + (x >> 3)) * 32 + (y & 7) * 4 + ((x & 7) >> 1)];
    const c = x & 1 ? b & 15 : b >> 4;
    if (c) px.set([...DEFAULT_PALETTE.subarray(c * 3, c * 3 + 3), 255], (y * SIDE + x) * 4);
  }
  return px;
}
