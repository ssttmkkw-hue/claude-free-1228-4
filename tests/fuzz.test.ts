/**
 * 对拍测试：随机生成豆语程序，用一个直接照手册写的小解释器算出答案，再与编译后在机器上跑出的结果逐个变量比较。
 * 种子固定，失败时会打印出错的程序。想多跑一些：FUZZ=5000 npx vitest run tests/fuzz.test.ts
 */
import { expect, it } from 'vitest';
import { compileCart } from '../src/core/build';
import { Machine } from '../src/core/machine';

const ROUNDS = +((globalThis as { process?: { env: Record<string, string> } }).process?.env.FUZZ ?? 300);

type E =
  | { k: 'num'; v: number }
  | { k: 'var'; n: string }
  | { k: 'idx'; n: string; i: E }
  | { k: 'un'; op: string; a: E }
  | { k: 'bin'; op: string; a: E; b: E }
  | { k: 'call'; n: string; a: E[] };
type S =
  | { k: 'set'; n: string; i?: E; op: string; e: E }
  | { k: 'if'; c: E; a: S[]; b: S[] }
  | { k: 'for'; v: string; from: E; to: E; step: number; a: S[] }
  | { k: 'times'; n: E; a: S[] }
  | { k: 'skip'; c: E; what: '跳出' | '继续' };

const BYTES = ['a', 'b', 'c'], WORDS = ['甲', '乙'], LOGIC = ['==', '!=', '<', '>', '<=', '>=', '且', '或'];
/** 函数：f 返回 8 位并改动 a；g 返回 16 位并改动甲 */
const HEAD = `函数 f(p, q) { a += q; 返回 p ^ a }
函数 g(p, 大变量 q) { 甲 += p; 返回 q - 甲 }
`;

function make(seed: number) {
  const rnd = (n: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const pick = <T>(a: T[]) => a[rnd(a.length)];
  const num = (): E => ({ k: 'num', v: pick([0, 1, 2, 3, 4, 7, 8, 10, 16, 100, 127, 128, 200, 255]) });
  const expr = (d: number, calls = true): E => {
    if (d <= 0 || rnd(5) === 0) return rnd(3) ? { k: 'var', n: pick([...BYTES, ...WORDS]) } : num();
    switch (rnd(9)) {
      case 0: return { k: 'un', op: pick(['-', '~', '非']), a: { k: 'var', n: pick([...BYTES, ...WORDS]) } };
      case 1: return { k: 'idx', n: pick(['表', '大表']), i: { k: 'bin', op: '&', a: expr(d - 1, calls), b: { k: 'num', v: 7 } } };
      case 2: if (calls) return { k: 'call', n: pick(['f', 'g', '较大', '较小', '相差']), a: [expr(d - 1), expr(d - 1)] };
      // 不调用函数时，落到普通运算
      default: {
        const op = pick(['+', '-', '*', '/', '%', '&', '|', '^', '<<', '>>', ...LOGIC]);
        const a = expr(d - 1, calls);
        let b = expr(d - 1, calls);
        if ('/%'.includes(op)) b = { k: 'num', v: pick([1, 2, 3, 7, 8, 10, 100, 128]) };
        if (op === '<<' || op === '>>') b = { k: 'num', v: rnd(17) };
        // 两边都是数字会在编译时按不限位数折叠，规则不同，这里避开
        return a.k === 'num' && b.k === 'num' ? { k: 'bin', op, a: { k: 'var', n: 'b' }, b } : { k: 'bin', op, a, b };
      }
    }
  };
  let loops = 0;
  const stmts = (d: number, inLoop: boolean): S[] => Array.from({ length: 1 + rnd(3) }, (): S => {
    const r = d > 0 ? rnd(8) : 0;
    if (r === 5) return { k: 'if', c: expr(2), a: stmts(d - 1, inLoop), b: rnd(2) ? stmts(d - 1, inLoop) : [] };
    if (r === 6) {
      const step = pick([1, 1, 2, 5, -1, -3]);
      const [x, y] = [rnd(12), rnd(12)];
      const v = (n: number): E => ({ k: 'num', v: n });
      return { k: 'for', v: 'i' + ++loops, from: v(x), to: rnd(2) ? v(y) : { k: 'bin', op: '%', a: { k: 'var', n: 'c' }, b: v(10) }, step, a: stmts(d - 1, true) };
    }
    if (r === 7) return { k: 'times', n: { k: 'bin', op: '&', a: expr(1), b: { k: 'num', v: 7 } }, a: stmts(d - 1, true) };
    if (inLoop && rnd(6) === 0) return { k: 'skip', c: expr(1), what: pick(['跳出', '继续']) };
    const t = rnd(4);
    const n = t === 0 ? '表' : t === 1 ? '大表' : pick([...BYTES, ...WORDS]);
    return { k: 'set', n, i: t < 2 ? { k: 'bin', op: '&', a: expr(1), b: { k: 'num', v: 7 } } : undefined, op: pick(['=', '=', '+=', '-=', '^=']), e: expr(3) };
  });
  return stmts(3, false);
}

const show = (e: E): string => {
  switch (e.k) {
    case 'num': return String(e.v);
    case 'var': return e.n;
    case 'idx': return `${e.n}[${show(e.i)}]`;
    case 'un': return `(${e.op} ${show(e.a)})`;
    case 'bin': return `(${show(e.a)} ${e.op} ${show(e.b)})`;
    case 'call': return `${e.n}(${e.a.map(show).join(', ')})`;
  }
};
const text = (list: S[], pad = ''): string => list.map((s) => {
  const body = (a: S[]) => `{\n${text(a, pad + '  ')}${pad}}`;
  switch (s.k) {
    case 'set': return `${pad}${s.n}${s.i ? `[${show(s.i)}]` : ''} ${s.op} ${show(s.e)}\n`;
    case 'if': return `${pad}如果 ${show(s.c)} ${body(s.a)}${s.b.length ? ` 否则 ${body(s.b)}` : ''}\n`;
    case 'for': return `${pad}从 ${s.v} = ${show(s.from)} 到 ${show(s.to)} 每次 ${s.step} ${body(s.a)}\n`;
    case 'times': return `${pad}重复 ${show(s.n)} 次 ${body(s.a)}\n`;
    case 'skip': return `${pad}如果 ${show(s.c)} { ${s.what} }\n`;
  }
}).join('');

/** 照手册写的解释器：式子里只要有 16 位的东西，或要求 16 位结果，就整个按 16 位算 */
function interpret(list: S[]) {
  const v: Record<string, number> = { a: 77, b: 5, c: 200, 甲: 1000, 乙: 60000 };
  const arr: Record<string, number[]> = { 表: [9, 8, 7, 6, 5, 4, 3, 2], 大表: [300, 1, 65535, 256, 255, 4096, 7, 0] };
  let fuel = 20000;
  const wide = (e: E): boolean => {
    switch (e.k) {
      case 'num': return false;
      case 'var': return WORDS.includes(e.n);
      case 'idx': return e.n === '大表';
      case 'un': return e.op !== '非' && wide(e.a);
      case 'bin': return !LOGIC.includes(e.op) && (wide(e.a) || wide(e.b));
      case 'call': return e.n === 'g' || (e.n !== 'f' && e.a.some(wide));
    }
  };
  const ev = (e: E, w = wide(e)): number => {
    if (wide(e)) w = true; // 只要低 8 位时，也得先按 16 位算完
    const m = w ? 0xffff : 255;
    switch (e.k) {
      case 'num': return e.v;
      case 'var': return v[e.n];
      case 'idx': return arr[e.n][ev(e.i) & 255];
      case 'un': return e.op === '非' ? +!ev(e.a) : (e.op === '-' ? -ev(e.a, w) : ~ev(e.a, w)) & m;
      case 'call': {
        if (e.n === 'f') { const p = ev(e.a[0]) & 255, q = ev(e.a[1]) & 255; v.a = (v.a + q) & 255; return p ^ v.a; }
        if (e.n === 'g') { const p = ev(e.a[0]) & 255, q = ev(e.a[1], true); v.甲 = (v.甲 + p) & 0xffff; return (q - v.甲) & 0xffff; }
        const inner = wide(e), x = ev(e.a[0], inner), y = ev(e.a[1], inner);
        return e.n === '较大' ? Math.max(x, y) : e.n === '较小' ? Math.min(x, y) : Math.abs(x - y);
      }
      case 'bin': {
        if (e.op === '且') return +(!!ev(e.a) && !!ev(e.b));
        if (e.op === '或') return +(!!ev(e.a) || !!ev(e.b));
        const both = LOGIC.includes(e.op) ? wide(e.a) || wide(e.b) : w;
        const x = ev(e.a, both), y = ev(e.b, both);
        switch (e.op) {
          case '+': return (x + y) & m;
          case '-': return (x - y) & m;
          case '*': return (x * y) & m;
          case '/': return Math.floor(x / y);
          case '%': return x % y;
          case '&': return x & y;
          case '|': return x | y;
          case '^': return x ^ y;
          case '<<': return (x << y) & m;
          case '>>': return x >> y;
          case '==': return +(x === y);
          case '!=': return +(x !== y);
          case '<': return +(x < y);
          case '>': return +(x > y);
          case '<=': return +(x <= y);
          default: return +(x >= y);
        }
      }
    }
  };
  /** 返回 '跳出' 或 '继续' 表示正在离开循环体 */
  const run = (a: S[]): string => {
    for (const s of a) {
      if (!fuel--) throw new Error('太久');
      if (s.k === 'set') {
        const big = WORDS.includes(s.n) || s.n === '大表';
        const at = s.i && ev(s.i) & 255;
        const e: E = s.op === '=' ? s.e : { k: 'bin', op: s.op[0], a: s.i ? { k: 'idx', n: s.n, i: s.i } : { k: 'var', n: s.n }, b: s.e };
        const r = ev(e, big || wide(e)) & (big ? 0xffff : 255);
        if (at === undefined) v[s.n] = r; else arr[s.n][at] = r;
      } else if (s.k === 'if') {
        const r = run(ev(s.c) ? s.a : s.b);
        if (r) return r;
      } else if (s.k === 'skip') {
        if (ev(s.c)) return s.what;
      } else if (s.k === 'times') {
        for (let n = ev(s.n); n > 0; n--) if (run(s.a) === '跳出') break;
      } else {
        for (let i = ev(s.from); s.step > 0 ? i <= ev(s.to) : i >= ev(s.to); i += s.step) if (run(s.a) === '跳出') break;
      }
    }
    return '';
  };
  run(list);
  return { ...v, 表: arr.表, 大表: arr.大表 };
}

it(`随机程序 ${ROUNDS} 个：编译后的结果与解释器一致`, () => {
  let ran = 0;
  for (let seed = 1; seed <= ROUNDS; seed++) {
    const list = make(seed);
    let want: ReturnType<typeof interpret>;
    try { want = interpret(list); } catch { continue; }
    const source = `变量 a = 77, b = 5, c = 200\n大变量 甲 = 1000, 乙 = 60000\n数组 表[8]\n大数组 大表[8]\n${HEAD}`
      + [9, 8, 7, 6, 5, 4, 3, 2].map((x, i) => `表[${i}] = ${x}\n`).join('') + [300, 1, 65535, 256, 255, 4096, 7, 0].map((x, i) => `大表[${i}] = ${x}\n`).join('')
      + text(list);
    const r = compileCart({ lang: 'dou', source });
    if (!r.ok) throw new Error(`种子 ${seed} 编译失败：${r.errors[0].line} 行 ${r.errors[0].msg}\n${source}`);
    const m = new Machine();
    m.load({ chunks: r.chunks });
    for (let i = 0; i < 400 && !m.cpu.halted; i++) m.runFrame();
    const at = (n: string) => r.symbols.get(n)!.value;
    const got: Record<string, unknown> = {};
    for (const n of BYTES) got[n] = m.mem[at(n)];
    for (const n of WORDS) got[n] = m.mem[at(n)] | (m.mem[at(n) + 1] << 8);
    got.表 = [...m.mem.slice(at('表'), at('表') + 8)];
    got.大表 = Array.from({ length: 8 }, (_, i) => m.mem[at('大表') + i] | (m.mem[at('大表') + 8 + i] << 8));
    expect({ fault: m.cpu.fault, halted: m.cpu.halted, sp: m.cpu.sp, ...got }, `种子 ${seed}\n${source}`).toEqual({ fault: '', halted: true, sp: 0, ...want });
    ran++;
  }
  expect(ran).toBeGreaterThan(ROUNDS / 2);
}, 60000 + ROUNDS * 400);
