import { expect, it } from 'vitest';
import { compileCart } from '../src/core/build';
import { toRom } from '../src/core/cart';
import { Machine, type Snapshot } from '../src/core/machine';
import { EXAMPLES } from '../src/content/examples';

/**
 * 关卡可通关验证：在真机上做广度优先搜索。
 * 从起点出发，尝试「走、停、各种长度的跳」，记录碰到过的所有黄豆。
 * 掉进坑会回到起点，所以各处互相连通，只需每颗都曾够到即可。
 */
it('跳跳豆腐：12 颗黄豆全部够得着', () => {
  const cart = EXAMPLES.find((e) => e.id === 'jump')!.cart;
  const r = compileCart(cart);
  const m = new Machine();
  m.load(toRom(cart, r.chunks));
  const addr = (n: string) => r.symbols.get(n)!.value;
  const beans = [...cart.map.keys()].filter((i) => cart.map[i] === 6);
  expect(beans.length).toBe(12);
  const got = new Set<number>();
  for (let i = 0; i < 60; i++) { m.setInput(0, 0); m.runFrame(); }
  const seen = new Set<number>();
  const queue: Snapshot[] = [m.save()];
  while (queue.length && got.size < 12) {
    const s = queue.shift()!;
    for (const [pad, hold] of [[8, 0], [4, 0], [8, 30], [4, 30], [16, 30], [8, 6], [4, 6]]) {
      m.restore(s);
      for (let f = 0; f < 48; f++) {
        m.setInput((f < 40 ? pad & 12 : 0) | (f > 0 && f <= hold ? 16 : 0), 0);
        m.runFrame();
        if (f > 3 && hold && m.mem[addr('着地')]) break;
        if (!hold && f >= 5) break;
      }
      for (const b of beans) if (m.mem[0xc000 + b] === 0) got.add(b);
      if (!m.mem[addr('着地')]) continue;
      const k = (m.mem[addr('x')] >> 2) * 256 + m.mem[addr('y')];
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push(m.save());
    }
  }
  expect(beans.filter((b) => !got.has(b)).map((b) => [b % 32, b >> 5])).toEqual([]);
}, 60000);
