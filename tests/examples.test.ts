import { describe, expect, it } from 'vitest';
import { assemble } from '../src/core/asm';
import { compileCart } from '../src/core/build';
import { Machine } from '../src/core/machine';
import { toRom } from '../src/core/cart';
import { EXAMPLES } from '../src/content/examples';
import { LESSONS } from '../src/content/lessons';
import { getPixel } from '../src/core/video';

const drive = (m: Machine, n: number) => {
  for (let f = 0; f < n; f++) {
    // 伪随机但固定的按键序列
    m.setInput(((f >> 4) * 37) & 255, f & 16 ? 65 + ((f >> 5) % 20) : 0);
    const why = m.runFrame();
    if (why !== 'frame') throw new Error(`第 ${f} 帧停下：${why} ${m.cpu.fault}`);
  }
};
const colors = (m: Machine) => new Set(new Uint32Array(m.screen.buffer)).size;

const all = [...EXAMPLES.map((e) => ({ title: '示例 ' + e.title, cart: e.cart })), ...LESSONS.map((l) => ({ title: '教程 ' + l.title, cart: l.cart }))];

describe('示例与教程', () => {
  it('数量符合设计', () => {
    expect(EXAMPLES.length).toBeGreaterThanOrEqual(5);
    expect(LESSONS.length).toBeGreaterThanOrEqual(7);
  });
  for (const { title, cart } of all)
    it(`${title}：能汇编、能运行、有画面、可复现`, () => {
      const r = compileCart(cart);
      expect(r.errors).toEqual([]);
      const go = () => {
        const m = new Machine();
        m.load(toRom(cart, r.chunks));
        drive(m, 300);
        return m;
      };
      const a = go();
      expect(colors(a)).toBeGreaterThan(1);
      expect(go().hash()).toBe(a.hash());
    });
  it('空程序会立刻停机而不是跑飞', () => {
    const m = new Machine();
    m.load({ chunks: assemble('').chunks });
    m.runFrame();
    expect(m.cpu.halted).toBe(true);
  });
});

describe('画面内容', () => {
  const start = (id: string) => {
    const cart = [...EXAMPLES, ...LESSONS].find((e) => e.id === id)!.cart;
    const m = new Machine();
    m.load(toRom(cart, compileCart(cart).chunks));
    return m;
  };
  it('钢琴有五个黑键，按 A 会发声并亮灯', () => {
    const m = start('piano');
    for (let i = 0; i < 5; i++) m.runFrame();
    for (const x of [17, 31, 59, 73, 87]) expect(getPixel(m.mem, x + 1, 55)).toBe(0);
    m.setInput(0, 65);
    m.runFrame();
    expect(m.sound()[0]).toBe(262);
    expect(getPixel(m.mem, 14, 92)).toBe(4);
  });
  it('接豆腐：漏掉三块后显示结束语，按 Z 重来', () => {
    const m = start('lesson7');
    m.runFrame();
    for (let i = 0; i < 900; i++) { m.setInput(4, 0); m.runFrame(); }
    const row = () => Array.from({ length: 36 }, (_, i) => getPixel(m.mem, 46 + i, 56)).filter((c) => c === 1).length;
    // 「GAME OVER」第一行的点数
    expect(row()).toBeGreaterThan(8);
    m.setInput(16, 0); m.runFrame();
    m.setInput(0, 0); m.runFrame(); m.runFrame();
    expect(row()).toBeLessThan(3);
  });
});
