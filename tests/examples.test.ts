import { describe, expect, it } from 'vitest';
import { assemble } from '../src/core/asm';
import { compileCart } from '../src/core/build';
import { Machine } from '../src/core/machine';
import { toRom } from '../src/core/cart';
import { EXAMPLES } from '../src/content/examples';
import { LESSONS } from '../src/content/lessons';
import { getPixel } from '../src/core/video';

it('砸豆腐：自动接球能过关，分数超过 255，输光后记录最高分', () => {
  const cart = EXAMPLES.find((e) => e.id === 'brick')!.cart;
  const r = compileCart(cart);
  const m = new Machine();
  m.load(toRom(cart, r.chunks));
  const at = (n: string) => r.symbols.get(n)!.value;
  const v = (n: string) => m.mem[at(n)], w = (n: string) => m.mem[at(n)] | (m.mem[at(n) + 1] << 8);
  let slowest = 0;
  for (let f = 0; f < 20000 && v('关') < 1; f++) {
    // 接球点轮流变化，免得球一直走同一条路
    const aim = (w('球X') >> 8) - 4 - ((f >> 7) * 5) % 17;
    m.setInput((v('板') > aim + 1 ? 4 : v('板') < aim - 1 ? 8 : 0) | (v('粘着') && f & 1 ? 16 : 0), 0);
    expect(m.runFrame()).toBe('frame');
    slowest = Math.max(slowest, m.busy);
    expect(w('球X') >> 8).toBeLessThanOrEqual(124);
  }
  expect(v('关')).toBe(1);
  expect(w('分数')).toBeGreaterThan(400);
  expect(slowest, '每帧都来得及算完').toBeLessThan(81920);
  const left = [...m.mem.slice(at('砖'), at('砖') + 40)].reduce((a, b) => a + b);
  expect(left).toBe(v('剩'));
  for (let f = 0; f < 3000 && !m.saveRam()[1]; f++) { m.setInput(4 | (f & 1 ? 16 : 0), 0); m.runFrame(); }
  expect(m.saveRam()[0] | (m.saveRam()[1] << 8)).toBe(w('分数'));
}, 60000);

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

it('贪吃蛇：吃到豆子会加分，撞墙后显示结束', () => {
  const cart = EXAMPLES.find((e) => e.id === 'snake')!.cart;
  const r = compileCart(cart);
  const m = new Machine();
  m.load(toRom(cart, r.chunks));
  const v = (n: string) => m.mem[r.symbols.get(n)!.value];
  const press = (k: number) => { m.setInput(k, 0); m.runFrame(); m.setInput(0, 0); };
  m.runFrame(); m.runFrame();
  // 简单的自动驾驶：先对齐一个方向，再对齐另一个
  for (let f = 0; f < 4000 && v('分数') < 3; f++) {
    const x = m.mem[r.symbols.get('蛇X')!.value + v('头')], y = m.mem[r.symbols.get('蛇Y')!.value + v('头')], d = v('方向');
    const want = x !== v('豆X') ? (x < v('豆X') ? 8 : 4) : y < v('豆Y') ? 2 : 1;
    const opposite: Record<number, number> = { 1: 2, 2: 1, 4: 8, 8: 4 };
    press(want === opposite[d] ? (d & 3 ? (x > 7 ? 4 : 8) : y > 7 ? 1 : 2) : want);
    m.runFrame();
  }
  expect(v('分数')).toBeGreaterThanOrEqual(3);
  for (let f = 0; f < 400; f++) { m.setInput(0, 0); m.runFrame(); }
  expect(getPixel(m.mem, 24, 50)).toBe(1); // 结束框的边
  expect(m.saveRam()[0], '最高分写进存档').toBe(v('分数'));
});

it('烟花：火星最多时每帧也来得及算完', () => {
  const cart = EXAMPLES.find((e) => e.id === 'fire')!.cart;
  const m = new Machine();
  m.load(toRom(cart, compileCart(cart).chunks));
  let slowest = 0;
  for (let f = 0; f < 600; f++) { m.setInput(f % 8 ? 0 : 16, 0); m.runFrame(); slowest = Math.max(slowest, m.busy); }
  expect(slowest).toBeLessThan(81920);
});

it('打辣椒：自动瞄准能得分，输光后记录最高分，结束曲只放一遍', () => {
  const cart = EXAMPLES.find((e) => e.id === 'shooter')!.cart;
  const r = compileCart(cart);
  const m = new Machine();
  m.load(toRom(cart, r.chunks));
  const at = (n: string) => r.symbols.get(n)!.value;
  const v = (n: string) => m.mem[at(n)], w = () => v('分数') | (m.mem[at('分数') + 1] << 8);
  const frame = (pad: number) => { m.setInput(pad, 0); expect(m.runFrame()).toBe('frame'); expect(m.busy).toBeLessThan(81920); };
  for (let i = 0; i < 100; i++) frame(0); // 倒计时
  expect(m.mem[0xc640]).toBe(1);
  for (let f = 0; f < 4000 && w() < 300 && v('命'); f++) {
    // 追最低的那个辣椒
    let best = 0, low = -1;
    for (let k = 0; k < 5; k++) { const y = m.mem[at('椒Y') + k]; if (y < 200 && y > low) { low = y; best = m.mem[at('椒X') + k]; } }
    frame((low < 0 || Math.abs(v('x') - best) < 2 ? 0 : v('x') > best ? 4 : 8) | 16);
    expect(v('x')).toBeLessThanOrEqual(120);
  }
  expect(w()).toBeGreaterThan(255);
  for (let f = 0; f < 4000 && v('命'); f++) frame(4);
  expect(v('命')).toBe(0);
  for (let f = 0; f < 300; f++) frame(0);
  expect(m.saveRam()[0] | (m.saveRam()[1] << 8)).toBe(w());
  expect(m.mem[0xc640]).toBe(0);
}, 60000);
