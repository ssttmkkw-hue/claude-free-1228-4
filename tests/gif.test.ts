import { describe, expect, it } from 'vitest';
import { encodeGif } from '../src/core/gif';
import { History } from '../src/core/history';
import { Machine } from '../src/core/machine';
import { build } from './helpers';

/** 独立写的最小解码器，用来核对编码结果 */
function decode(d: Uint8Array) {
  const u16 = (o: number) => d[o] | (d[o + 1] << 8);
  const w = u16(6), h = u16(8);
  expect(String.fromCharCode(...d.slice(0, 6))).toBe('GIF89a');
  const canvas = new Uint32Array(w * h);
  const frames: { px: Uint32Array; delay: number }[] = [];
  let o = 13, delay = 0, clear = -1;
  while (d[o] !== 0x3b) {
    if (d[o] === 0x21) {
      if (d[o + 1] === 0xf9) { delay = u16(o + 4); clear = d[o + 3] & 1 ? d[o + 6] : -1; }
      o += 2;
      while (d[o]) o += d[o] + 1;
      o++;
      continue;
    }
    expect(d[o]).toBe(0x2c);
    const x = u16(o + 1), y = u16(o + 3), fw = u16(o + 5), fh = u16(o + 7), n = 2 << (d[o + 9] & 7);
    o += 10;
    const pal = Array.from({ length: n }, (_, i) => (d[o + i * 3] << 16) | (d[o + i * 3 + 1] << 8) | d[o + i * 3 + 2]);
    o += n * 3;
    const min = d[o++], bytes: number[] = [];
    while (d[o]) { bytes.push(...d.slice(o + 1, o + 1 + d[o])); o += d[o] + 1; }
    o++;
    let bit = 0, size = min + 1, prev: number[] | null = null, table: number[][] = [];
    const out: number[] = [], CLR = 1 << min;
    const reset = () => { table = Array.from({ length: CLR + 2 }, (_, i) => [i]); size = min + 1; prev = null; };
    for (;;) {
      let c = 0;
      for (let k = 0; k < size; k++, bit++) c |= ((bytes[bit >> 3] >> (bit & 7)) & 1) << k;
      if (c === CLR) { reset(); continue; }
      if (c === CLR + 1) break;
      const s: number[] = table[c] ?? [...prev!, prev![0]];
      out.push(...s);
      if (prev && table.length < 4096) table.push([...prev, s[0]]);
      if (table.length === 1 << size && size < 12) size++;
      prev = s;
    }
    expect(out.length).toBe(fw * fh);
    out.forEach((c, i) => { if (c !== clear) canvas[(y + ((i / fw) | 0)) * w + x + (i % fw)] = pal[c]; });
    frames.push({ px: canvas.slice(), delay });
  }
  expect(o).toBe(d.length - 1);
  return { w, h, frames };
}
const rgb = (f: Uint8ClampedArray) => Uint32Array.from({ length: f.length / 4 }, (_, i) => (f[i * 4] << 16) | (f[i * 4 + 1] << 8) | f[i * 4 + 2]);

describe('GIF 动图', () => {
  it('解码后与原画面逐点一致；静止的画面合并', () => {
    let s = 7;
    const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) >> 16;
    const make = (colors: number) => Uint8ClampedArray.from({ length: 64 * 64 * 4 }, (_, i) => 255 * +(i % 4 === 3)).map((v, i, a) => {
      if (i % 4 === 0) { const c = rnd() % colors; a[i + 1] = c; a[i + 2] = 255 - c; return c; }
      return i % 4 === 3 ? 255 : a[i];
    });
    const a = make(16), b = a.slice(), c = make(200);
    b.set([9, 9, 9], (20 * 64 + 30) * 4);
    const g = decode(encodeGif([a, a, b, c], 64, 64, 5));
    expect(g.frames.map((f) => f.delay)).toEqual([10, 5, 5]);
    [a, b, c].forEach((f, i) => expect(g.frames[i].px.join()).toBe(rgb(f).join()));
  });
  it('放大；颜色太多时降低精度而不是出错', () => {
    const f = Uint8ClampedArray.from({ length: 32 * 32 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 7) & 255 ^ (i >> 5)));
    const g = decode(encodeGif([f], 32, 32, 5, 2));
    expect([g.w, g.h]).toEqual([64, 64]);
    const want = rgb(f), got = g.frames[0].px;
    for (let i = 0; i < 1024; i++) for (const k of [16, 8, 0]) expect(Math.abs(((want[i] >> k) & 255) - ((got[((i >> 5) * 64 + (i & 31)) * 2] >> k) & 255))).toBeLessThan(64);
  });
});

it('顺序重演：每一帧与当时一致，包括中途的外部修改', () => {
  const { m } = build('环: WAIT\nRND R0\nST [GX],R0\nRND R0\nST [GY],R0\nMOV R0,3\nST [GCOL],R0\nMOV R0,CMD_PIXEL\nST [GCMD],R0\nJMP 环');
  const h = new History(10);
  const want: string[] = [];
  for (let f = 0; f < 45; f++) {
    want.push(m.hash());
    h.record(m, f & 255, 0);
    m.setInput(f & 255, 0);
    m.runFrame();
    if (f === 23) { m.mem[0xc500] = 200; h.mark(); }
  }
  const other = new Machine(), got: string[] = [];
  const before = m.hash();
  h.play(other, 5, 44, (f) => { if (f !== 24) got.push(other.hash()); });
  want.splice(24, 1);
  expect(got).toEqual(want.slice(5));
  expect(m.hash()).toBe(before);
});
