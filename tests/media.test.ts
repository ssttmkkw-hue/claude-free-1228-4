import { describe, expect, it } from 'vitest';
import { DEFAULT_PALETTE } from '../src/core/hw';
import { fitImage, nearestColor, placeImage, sheetPixels } from '../src/core/image';
import { encodeWav, renderSong } from '../src/core/wav';
import { defaultMusic } from '../src/core/cart';

describe('图片与图案表互换', () => {
  it('导出再导入，一个点都不变', () => {
    const tiles = Uint8Array.from({ length: 8192 }, (_, i) => (i * 37 + (i >> 5)) & 255);
    const r = placeImage(new Uint8Array(8192), 0, sheetPixels(tiles), 128, 128);
    expect(r.cut).toBe(false);
    expect(r.tiles).toEqual(tiles);
  });
  it('每种颜色都认得回来，相近的颜色归到最近的一种', () => {
    for (let i = 1; i < 16; i++) {
      const [r, g, b] = DEFAULT_PALETTE.subarray(i * 3, i * 3 + 3);
      expect(nearestColor(r, g, b)).toBe(i);
    }
    expect(nearestColor(255, 255, 255)).toBe(1);
    expect(nearestColor(0, 0, 0)).toBe(15); // 纯黑不能变成 0，否则就透明了
  });
  it('从指定图案放起，透明处为 0，超出部分裁掉，其余不动', () => {
    const px = new Uint8ClampedArray(16 * 8 * 4);
    px.set([...DEFAULT_PALETTE.subarray(12, 15), 255], 0); // 左上角一个红点
    const before = new Uint8Array(8192).fill(0x77);
    const { tiles, cut } = placeImage(before, 15, px, 16, 8);
    expect(cut).toBe(true);
    expect(tiles[15 * 32]).toBe(0x40);
    expect(tiles.slice(15 * 32 + 1, 16 * 32).every((v) => v === 0)).toBe(true);
    expect(tiles[16 * 32]).toBe(0x77);
    expect(before[15 * 32]).toBe(0x77);
  });
  it('大图等比缩小，小图不放大', () => {
    expect(fitImage(512, 256)).toEqual({ w: 128, h: 64 });
    expect(fitImage(10, 20)).toEqual({ w: 10, h: 20 });
    expect(fitImage(5000, 1)).toEqual({ w: 128, h: 1 });
  });
});

describe('WAV 导出', () => {
  const song = (order: number[]) => {
    const m = defaultMusic();
    m[0] = 2;
    m[1] = order.length;
    m.set(order, 2);
    for (let p = 0; p < 2; p++) m.set([69, 0], 0x100 + p * 256);
    return m;
  };
  const frames = (m: Uint8Array, n = 1) => renderSong(m, n, 6000).length / 100;
  it('循环的曲子放一遍，只放一遍的多留一秒', () => {
    expect(frames(song([0]))).toBe(64);
    expect(frames(song([0, 1, 0]))).toBe(192);
    expect(frames(song([0, 1 | 0x80, 0 | 0x40]), 1)).toBe(128);
    expect(frames(song([0, 1 | 0x80, 0 | 0x40]), 2)).toBe(64 + 60);
  });
  it('有声音、不破音，文件头正确', () => {
    const pcm = renderSong(song([0]), 1);
    const peak = pcm.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThan(1);
    const w = encodeWav(pcm), v = new DataView(w.buffer);
    expect(String.fromCharCode(...w.slice(0, 4), ...w.slice(8, 12))).toBe('RIFFWAVE');
    expect([v.getUint32(4, true) + 8, v.getUint32(40, true) + 44]).toEqual([w.length, w.length]);
    expect(v.getInt16(44 + 2000, true)).toBe(Math.round(pcm[1000] * 32767));
  });
});
