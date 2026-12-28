/** GIF 动图编码器：逐帧调色板，只保存变化的矩形区域。零依赖。 */

/** 把一帧的颜色编成序号。超过 255 种时逐步降低精度（如每行换色的光栅效果） */
function quantize(px: Uint8ClampedArray): { index: Uint8Array; colors: number[] } {
  const n = px.length / 4;
  const index = new Uint8Array(n);
  for (let bits = 8; ; bits--) {
    const mask = (0xff << (8 - bits)) & 0xff;
    const seen = new Map<number, number>();
    const colors: number[] = [];
    let ok = true;
    for (let i = 0; i < n; i++) {
      const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
      const key = ((r & mask) << 16) | ((g & mask) << 8) | (b & mask);
      let k = seen.get(key);
      if (k === undefined) {
        if (colors.length === 255) { ok = false; break; } // 留一个给「透明」
        k = colors.length;
        seen.set(key, k);
        colors.push((r << 16) | (g << 8) | b);
      }
      index[i] = k;
    }
    if (ok) return { index, colors };
  }
}

/** GIF 使用的变长 LZW 压缩，结果切成最多 255 字节的小块 */
function lzw(index: Uint8Array, minBits: number, out: number[]) {
  const clear = 1 << minBits;
  let bits = minBits + 1, next = clear + 2, acc = 0, have = 0;
  let dict = new Map<number, number>();
  const block: number[] = [];
  const flush = () => { if (block.length) out.push(block.length, ...block); block.length = 0; };
  const put = (code: number) => {
    acc |= code << have;
    have += bits;
    while (have >= 8) {
      block.push(acc & 255);
      if (block.length === 255) flush();
      acc >>>= 8;
      have -= 8;
    }
  };
  put(clear);
  let cur = index[0];
  for (let i = 1; i < index.length; i++) {
    const key = (cur << 8) | index[i];
    const known = dict.get(key);
    if (known !== undefined) { cur = known; continue; }
    put(cur);
    if (next === 4096) {
      put(clear);
      dict = new Map();
      bits = minBits + 1;
      next = clear + 2;
    } else {
      if (next === 1 << bits) bits++;
      dict.set(key, next++);
    }
    cur = index[i];
  }
  put(cur);
  put(clear + 1);
  if (have > 0) block.push(acc & 255);
  flush();
  out.push(0);
}

/** frames 为 w × h 的 RGBA 画面。放大 scale 倍，每帧停留 delay 百分之一秒，循环播放 */
export function encodeGif(frames: Uint8ClampedArray[], w: number, h: number, delay: number, scale = 1): Uint8Array {
  if (!frames.length) throw new Error('没有可以导出的画面');
  const u16 = (n: number) => [n & 255, n >> 8];
  const parts: Uint8Array[] = [];
  parts.push(Uint8Array.from([
    ...[...'GIF89a'].map((c) => c.charCodeAt(0)), ...u16(w * scale), ...u16(h * scale), 0, 0, 0,
    0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0,
  ]));
  let prev: Uint32Array | null = null;
  // 画面没变就延长上一帧，不重复存
  const shown: { px: Uint8ClampedArray; time: number }[] = [];
  for (const px of frames) {
    const last = shown.at(-1);
    if (last && same(last.px, px)) last.time += delay;
    else shown.push({ px, time: delay });
  }
  for (const { px, time } of shown) {
    const now = new Uint32Array(px.buffer, px.byteOffset, w * h);
    let x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
    if (prev) {
      x0 = w; y0 = h; x1 = y1 = -1;
      for (let i = 0; i < now.length; i++) if (now[i] !== prev[i]) {
        const x = i % w, y = (i / w) | 0;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = y;
      }
    }
    const { index, colors } = quantize(px);
    const clear = colors.length; // 透明色：与上一帧相同的点
    let bits = 2;
    while (1 << bits < colors.length + 1) bits++;
    const cw = (x1 - x0 + 1) * scale, ch = (y1 - y0 + 1) * scale;
    const img = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const i = (y0 + ((y / scale) | 0)) * w + x0 + ((x / scale) | 0);
      img[y * cw + x] = prev && now[i] === prev[i] ? clear : index[i];
    }
    const out = [
      0x21, 0xf9, 4, prev ? 0x05 : 0x04, ...u16(Math.min(65535, time)), clear, 0,
      0x2c, ...u16(x0 * scale), ...u16(y0 * scale), ...u16(cw), ...u16(ch), 0x80 | (bits - 1),
    ];
    for (let i = 0; i < 1 << bits; i++) { const c = colors[i] ?? 0; out.push(c >> 16, (c >> 8) & 255, c & 255); }
    out.push(bits);
    lzw(img, bits, out);
    parts.push(Uint8Array.from(out));
    prev = now;
  }
  parts.push(Uint8Array.of(0x3b));
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  return all;
}

const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.every((v, i) => v === b[i]);
