import { describe, expect, it } from 'vitest';
import { build } from './helpers';
import { History } from '../src/core/history';
import { hide, pixelsNeeded, reveal } from '../src/core/stego';

const src = `
环: WAIT
LD R1,[PAD]
ADD R2,R1
RND R0
ADD R0,R2
ST [GX],R0
RND R0
ST [GY],R0
ST [GCOL],R2
MOV R0,CMD_PIXEL
ST [GCMD],R0
JMP 环`;

function play(frames: number) {
  const { m } = build(src);
  const h = new History(10, 200);
  const hashes: string[] = [];
  for (let f = 0; f < frames; f++) {
    hashes.push(m.hash());
    h.record(m, (f * 7) & 255, 0);
    m.setInput((f * 7) & 255, 0);
    m.runFrame();
  }
  hashes.push(m.hash());
  return { m, h, hashes };
}

describe('时间倒流', () => {
  it('任意一帧都能精确重现，包括往后重演', () => {
    const { m, h, hashes } = play(65);
    for (const f of [64, 33, 30, 29, 1, 0, 65]) {
      h.seek(m, f);
      expect(m.frame).toBe(f);
      expect(m.hash(), `第 ${f} 帧`).toBe(hashes[f]);
    }
  });
  it('倒退一条指令后再前进，回到原处', () => {
    const { m, h } = play(40);
    m.setInput(3, 0);
    h.record(m, 3, 0);
    for (let i = 0; i < 5; i++) m.stepInstruction();
    const pc = m.cpu.pc, n = m.icount;
    h.stepBack(m);
    expect(m.icount).toBe(n - 1);
    m.stepInstruction();
    expect(m.cpu.pc).toBe(pc);
  });
  it('从过去继续，旧的未来作废', () => {
    const { m, h } = play(50);
    h.seek(m, 20);
    h.record(m, 0, 0);
    expect(h.end).toBe(21);
  });
  it('只保留有限的历史', () => {
    const { m, h } = play(400);
    expect(h.start).toBeGreaterThan(150);
    expect(h.seek(m, 0)).toBeNull();
    h.seek(m, h.start + 3);
    expect(m.frame).toBe(h.start + 3);
  });
});

describe('图片藏数据', () => {
  it('往返一致，且颜色改动不超过 3', () => {
    const d = Uint8Array.from({ length: 500 }, (_, i) => (i * 31) & 255);
    const px = new Uint8ClampedArray(pixelsNeeded(500) * 4).fill(200);
    hide(px, d);
    expect([...reveal(px)]).toEqual([...d]);
    expect(px.every((v, i) => i % 4 === 3 || Math.abs(v - 200) <= 3)).toBe(true);
    px[60] ^= 1;
    expect(() => reveal(px)).toThrow(/损坏/);
    expect(() => reveal(new Uint8ClampedArray(400))).toThrow(/没有找到/);
  });
});
