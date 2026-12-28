import { describe, expect, it } from 'vitest';
import { CHIP8_DEMOS, Chip8, MODERN, CLASSIC, chip8Rom } from '../src/core/chip8';

const go = (ops: (number | string | number[])[], q = CLASSIC, steps = ops.filter((o) => typeof o === 'number').length) => {
  const c = new Chip8(q);
  c.load(chip8Rom(ops));
  for (let i = 0; i < steps; i++) c.step();
  expect(c.fault).toBe('');
  return c;
};
const lit = (c: Chip8) => c.screen.reduce((a, b) => a + b, 0);

describe('CHIP-8：按公开规格逐条验证', () => {
  it('6XNN 7XNN（不影响 VF）', () => { const c = go([0x60ff, 0x7002]); expect([c.v[0], c.v[15]]).toEqual([1, 0]); });
  it('1NNN 2NNN 00EE BNNN', () => {
    expect(go(['1x', 0x6001, ':x', 0x6102], CLASSIC, 2).v[0]).toBe(0);
    const c = go(['2f', 0x6102, '1end', ':f', 0x6001, 0x00ee, ':end', 0x6203], CLASSIC, 6);
    expect([...c.v.slice(0, 3)]).toEqual([1, 2, 3]);
    expect(go([0x6004, 0xb200], CLASSIC, 2).pc).toBe(0x204);
  });
  it('四种跳过', () => {
    const skipped = (ops: number[]) => go([...ops, 0x6e01, 0x6f00], CLASSIC, ops.length + 1).v[14] === 0;
    expect([skipped([0x6005, 0x3005]), skipped([0x6005, 0x3006]), skipped([0x6005, 0x4005]), skipped([0x6005, 0x4006])]).toEqual([true, false, false, true]);
    expect([skipped([0x5010]), skipped([0x6001, 0x5010]), skipped([0x9010]), skipped([0x6001, 0x9010])]).toEqual([true, false, false, true]);
  });
  const alu: [string, number, number, number, number, number][] = [
    ['8XY0', 0, 3, 9, 9, 0], ['8XY1', 1, 12, 3, 15, 0], ['8XY2', 2, 12, 6, 4, 0], ['8XY3', 3, 12, 6, 10, 0],
    ['8XY4 进位', 4, 200, 100, 44, 1], ['8XY4', 4, 1, 2, 3, 0], ['8XY5 无借位', 5, 9, 4, 5, 1], ['8XY5 相等', 5, 4, 4, 0, 1], ['8XY5 借位', 5, 4, 9, 251, 0],
    ['8XY7', 7, 4, 9, 5, 1], ['8XY7 借位', 7, 9, 4, 251, 0],
  ];
  for (const [n, k, a, b, r, f] of alu) it(n, () => { const c = go([0x6000 | a, 0x6100 | b, 0x8010 | k]); expect([c.v[0], c.v[15]]).toEqual([r, f]); });
  it('移位的两种流派', () => {
    const ops = [0x6005, 0x6183, 0x8016];
    expect([go(ops).v[0], go(ops).v[15]]).toEqual([0x41, 1]);
    expect([go(ops, MODERN).v[0], go(ops, MODERN).v[15]]).toEqual([2, 1]);
    expect(go([0x6181, 0x801e]).v[0]).toBe(2);
  });
  it('X 为 F 时，标志优先于结果', () => expect(go([0x6fff, 0x6102, 0x8f14]).v[15]).toBe(1));
  it('DXYN：异或、碰撞、起点绕回、边缘裁剪', () => {
    const c = go([0x6000, 0xf029, 0xd005]);
    expect([lit(c), c.v[15]]).toEqual([14, 0]);
    const d = go([0x6000, 0xf029, 0xd005, 0xd005]);
    expect([lit(d), d.v[15]]).toEqual([0, 1]);
    const e = go([0x603e, 0x613e, 0x6200, 0xf229, 0xd015]); // x=62 → 只剩两列；y=62 → 30，只剩两行
    expect(lit(e)).toBe(3);
  });
  it('FX33 FX55 FX65 FX1E', () => {
    const c = go([0x60fe, 0xa300, 0xf033, 0xf265]);
    expect([...c.v.slice(0, 3)]).toEqual([2, 5, 4]);
    expect(c.i).toBe(0x303);
    expect(go([0x6007, 0xa300, 0xf055], MODERN).i).toBe(0x300);
    expect(go([0x6007, 0xa300, 0xf01e]).i).toBe(0x307);
  });
  it('定时器每帧减一；FX0A 等到按键松开', () => {
    const c = new Chip8();
    c.load(chip8Rom([0x6005, 0xf015, 0xf10a, 0xf207, ':x', '1x']));
    c.frame(10);
    expect(c.delay).toBe(5);
    c.keys = 1 << 7;
    c.frame(10);
    expect(c.v[1]).toBe(0);
    c.keys = 0;
    c.frame(10);
    expect([c.v[1], c.v[2]]).toEqual([7, 3]);
  });
  it('EX9E EXA1', () => {
    const c = new Chip8();
    c.load(chip8Rom([0x6003, 0xe09e, 0x6101, 0xe0a1, 0x6201]));
    c.keys = 8;
    for (let i = 0; i < 4; i++) c.step();
    expect([c.v[1], c.v[2]]).toEqual([0, 1]);
  });
  it('无效指令报错', () => { const c = new Chip8(); c.load(Uint8Array.of(0xff, 0xff)); c.step(); expect(c.fault).toContain('FFFF'); });
});

describe('CHIP-8 自带程序', () => {
  for (const d of CHIP8_DEMOS)
    it(d.name, () => {
      const c = new Chip8();
      c.load(d.rom);
      for (let i = 0; i < 1000; i++) c.frame(d.speed);
      expect(c.fault).toBe('');
      expect(lit(c)).toBeGreaterThan(8);
    });
  it('接球：跟着球走就能得分', () => {
    const c = new Chip8();
    c.load(CHIP8_DEMOS[0].rom);
    for (let i = 0; i < 1500; i++) {
      c.keys = c.v[0] < c.v[4] + 3 ? 1 << 4 : c.v[0] > c.v[4] + 4 ? 1 << 6 : 0;
      c.frame(12);
    }
    expect(c.v[6]).toBeGreaterThan(5);
  });
});
