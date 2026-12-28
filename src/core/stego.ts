/**
 * 把数据藏进图片：每个像素的红绿蓝各借用最低 2 位，肉眼几乎看不出差别。
 * 布局：'TOF8'、长度（4 字节）、校验和（4 字节）、数据。
 */
const MAGIC = [0x54, 0x4f, 0x46, 0x38];
const HEAD = 12;

export const pixelsNeeded = (bytes: number) => Math.ceil(((bytes + HEAD) * 4) / 3);

const sum = (d: Uint8Array) => {
  let h = 0x811c9dc5;
  for (const b of d) h = Math.imul(h ^ b, 0x01000193);
  return h >>> 0;
};
const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];

export function hide(rgba: Uint8ClampedArray, data: Uint8Array) {
  if (pixelsNeeded(data.length) * 4 > rgba.length) throw new Error('图片太小，装不下这张卡带');
  const all = new Uint8Array(HEAD + data.length);
  all.set([...MAGIC, ...u32(data.length), ...u32(sum(data))]);
  all.set(data, HEAD);
  let k = 0;
  for (const b of all)
    for (let s = 0; s < 8; s += 2) {
      const i = Math.floor(k / 3) * 4 + (k % 3);
      rgba[i] = (rgba[i] & 0xfc) | ((b >> s) & 3);
      k++;
    }
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255; // 半透明会让浏览器改动颜色
}

export function reveal(rgba: Uint8ClampedArray): Uint8Array {
  const at = (n: number) => {
    let b = 0;
    for (let s = 0; s < 4; s++) {
      const k = n * 4 + s;
      b |= (rgba[Math.floor(k / 3) * 4 + (k % 3)] & 3) << (s * 2);
    }
    return b;
  };
  const w = (o: number) => (at(o) | (at(o + 1) << 8) | (at(o + 2) << 16) | (at(o + 3) << 24)) >>> 0;
  if (MAGIC.some((m, i) => at(i) !== m)) throw new Error('这张图片里没有找到卡带');
  const n = w(4);
  if (pixelsNeeded(n) * 4 > rgba.length) throw new Error('图片里的卡带不完整');
  const d = Uint8Array.from({ length: n }, (_, i) => at(HEAD + i));
  if (sum(d) !== w(8)) throw new Error('图片被压缩或修改过，里面的卡带损坏了。请使用原图传输');
  return d;
}
