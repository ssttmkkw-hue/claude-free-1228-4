import { describe, expect, it } from 'vitest';
import { compileCart } from '../src/core/build';
import { compileDou } from '../src/core/dou';
import { Machine } from '../src/core/machine';
import { getPixel } from '../src/core/video';

function exec(source: string, frames = 30, setup?: (m: Machine) => void) {
  const r = compileCart({ lang: 'dou', source });
  if (!r.ok) throw new Error(r.errors.map((e) => `${e.line}:${e.col} ${e.msg}`).join('\n') + '\n' + r.asm);
  const m = new Machine();
  m.load({ chunks: r.chunks });
  setup?.(m);
  for (let i = 0; i < frames && !m.cpu.halted; i++) m.runFrame();
  if (m.cpu.fault) throw new Error(m.cpu.fault);
  expect(m.cpu.sp, '栈应当平衡').toBe(0);
  return { m, r, v: (n: string) => m.mem[r.symbols.get(n)!.value], w: (n: string) => m.mem[r.symbols.get(n)!.value] | (m.mem[r.symbols.get(n)!.value + 1] << 8), at: (n: string, i: number) => m.mem[r.symbols.get(n)!.value + i] };
}
const err = (s: string) => compileDou(s).errors[0]?.msg ?? '没有报错';

describe('豆语：求值', () => {
  // 每个式子都让编译器分别以变量和常量形式计算，并与 JS 的结果对比
  const a = 77, b = 5, c = 200;
  const list: [string, number][] = [
    ['a + b', a + b], ['a - b', a - b], ['a * b', a * b], ['a / b', 15], ['a % b', 2], ['a + c', (a + c) & 255], ['b - a', (b - a) & 255],
    ['a & b', a & b], ['a | b', a | b], ['a ^ b', a ^ b], ['b << 3', 40], ['c >> 2', 50], ['-b', 251], ['~b', 250],
    ['a > b', 1], ['a < b', 0], ['a >= 77', 1], ['a <= 76', 0], ['a == 77', 1], ['a != 77', 0], ['c > 199', 1], ['c < 201', 1],
    ['a > b 且 c > a', 1], ['a > b 且 c < a', 0], ['a < b 或 c > a', 1], ['非 (a > b)', 0], ['非 b', 0], ['a < b || a == 0', 0],
    ['(a + b) * 2 - c / (b + 5)', 144], ['a - (b - (c - 190))', 82], ['b * b * b', 125], ['(a > b) + (c > a)', 2],
    ['a * 8', (a * 8) & 255], ['a / 4', 19], ['a % 16', 13], ['3 - b', 254], ['100 / b', 20], ['1 + 2 * 3', 7],
    ['(a + 1) / (b + 1)', 13], ['(a * 2) % (b * 3)', 4],
  ];
  for (const [e, want] of list)
    it(e, () => {
      expect(exec(`变量 a = ${a}, b = ${b}, c = ${c}\n变量 r = ${e}`).v('r')).toBe(want & 255);
      const k = e.replace(/a/g, String(a)).replace(/b/g, String(b)).replace(/c/g, String(c));
      if (/^[a-c]/.test(e) && want === (want & 255) && !/[-~]b|a [+*] [c8]/.test(e)) expect(exec(`变量 r = ${k}`).v('r')).toBe(want);
    });
});

describe('豆语：语句', () => {
  it('如果 / 否则 如果 / 否则', () => {
    const f = (x: number) => exec(`变量 x = ${x}, r\n如果 x < 10 { r = 1 } 否则 如果 x < 20 { r = 2 }\n否则 {\n r = 3\n}`).v('r');
    expect([f(5), f(15), f(25)]).toEqual([1, 2, 3]);
  });
  it('四种循环、跳出、继续', () => {
    expect(exec('变量 s\n从 i = 1 到 10 { s += i }').v('s')).toBe(55);
    expect(exec('变量 n\n从 i = 0 到 255 { n += 1 }\n变量 m = 7').v('m')).toBe(7);
    expect(exec('变量 s, k = 5\n从 i = k 到 3 { s += 1 }').v('s')).toBe(0);
    expect(exec('变量 s\n重复 7 次 { 重复 3 次 { s += 1 } }').v('s')).toBe(21);
    expect(exec('变量 s, z\n重复 z 次 { s += 1 }').v('s')).toBe(0);
    expect(exec('变量 x = 1\n当 x < 100 { x = x * 2 }').v('x')).toBe(128);
    expect(exec('变量 x\n循环 { x += 1\n 如果 x == 9 { 跳出 } }').v('x')).toBe(9);
    expect(exec('变量 s\n从 i = 1 到 10 { 如果 i % 2 { 继续 }\n s += i }').v('s')).toBe(30);
  });
  it('每次：步长与倒数，不越过终点也不绕回', () => {
    const seq = (a: number, b: number, s: number) => { const o: number[] = []; for (let i = a; s > 0 ? i <= b : i >= b; i += s) o.push(i); return o; };
    for (const [a, b, s] of [[10, 0, -1], [10, 0, -2], [9, 0, -4], [255, 0, -100], [0, 255, 50], [0, 10, 3], [250, 255, 1], [3, 5, -1], [5, 3, 2], [7, 7, -3], [0, 0, -1], [0, 255, 255]]) {
      const want = seq(a, b, s);
      for (const [decl, x, y] of [['', a, b], ['变量 a = ' + a + ', b = ' + b, 'a', 'b'], ['大变量 i', a, b], ['大变量 i, a = ' + a + ', b = ' + b, 'a', 'b']]) {
        const r = exec(`${decl}\n变量 n\n大变量 和\n从 i = ${x} 到 ${y} 每次 ${s} { n += 1; 和 += i }`);
        expect([r.v('n'), r.w('和')], `${decl} ${a}→${b} 每次 ${s}`).toEqual([want.length & 255, want.reduce((p, q) => p + q, 0)]);
      }
    }
    const r = exec('大变量 i\n变量 n\n从 i = 65535 到 60000 每次 0 - 1000 { n += 1 }');
    expect([r.v('n'), r.w('i')]).toEqual([6, 60535]);
    expect(exec('变量 n\n从 i = 9 到 1 每次 -1 { 如果 i & 1 { 继续 }\n n += i }').v('n')).toBe(20);
  });
  it('每次：报错', () => {
    expect(err('从 i = 0 到 9 每次 0 { }')).toMatch(/永远不会结束/);
    expect(err('变量 k\n从 i = 0 到 9 每次 k { }')).toMatch(/编译时/);
    expect(err('从 i = 0 到 9 每次 300 { }')).toMatch(/超出了一个字节/);
    expect(err('大变量 n = 300\n从 i = n 到 0 每次 -1 { }')).toMatch(/循环变量「i」/);
  });
  it('数组、数据、内存', () => {
    const { v, at, m } = exec(`数组 a[5]
数据 表 = 3, 1,
  4
从 i = 0 到 4 { a[i] = i * i }
a[1 + 1] += 表[2]
变量 r = a[a[1] + 1]
内存[RAM + 0x800 + r] = 表[0]
内存[RAM + 0x900] = 9`);
    expect(at('a', 4)).toBe(16);
    expect(v('r')).toBe(8);
    expect(m.mem[0xd808]).toBe(3);
    expect(m.mem[0xd900]).toBe(9);
  });
  it('函数、局部变量、嵌套调用', () => {
    const { v } = exec(`函数 加(x, y) { 返回 x + y }
函数 平方和(x, y) {
  变量 t = x * x
  返回 加(t, y * y)
}
变量 x = 1
变量 r = 加(加(1, 2), 加(3, 加(4, 5))) + 平方和(3, 4)`);
    expect(v('r')).toBe(40);
    expect(v('x')).toBe(1);
  });
});

describe('豆语：容易翻错的地方', () => {
  it('参数和局部变量优先于同名常量', () => {
    expect(exec('常量 速度 = 2\n函数 f(速度) { 速度 += 1\n 返回 速度 }\n变量 r = f(9), q = 速度').v('r')).toBe(10);
    expect(exec('常量 速度 = 2\n函数 f(速度) { 返回 速度 }\n变量 r = f(9), q = 速度').v('q')).toBe(2);
  });
  it('刚写过的只读寄存器，读到的是真实值', () => expect(exec('内存[PAD] = 5\n变量 r = 内存[PAD]').v('r')).toBe(0));
  it('函数改动变量时，仍按从左到右求值', () => {
    const f = '变量 x = 5, r\n数组 a[20]\n函数 f() { x = 9\n 返回 7 }\n';
    expect(exec(f + 'r = x > f()').v('r')).toBe(0);
    expect(exec(f + 'r = x <= f()').v('r')).toBe(1);
    expect(exec(f + 'a[x] = f()').at('a', 5)).toBe(7);
  });
  it('主程序和函数用同名循环变量，互不打乱（曾经死循环）', () => {
    const f = '函数 f() { 从 i = 0 到 3 { n += 1 } }', main = '从 i = 0 到 9 { f() }';
    for (const s of [[main, f], [f, main]]) expect(exec('变量 n\n' + s.join('\n')).v('n')).toBe(40);
    // 明确声明过的外层变量仍然共用
    expect(exec('变量 i\n函数 f() { 从 i = 0 到 3 { } }\nf()').v('i')).toBe(3);
  });
  it('带双下划线的名字不会撞在一起', () => expect(exec('函数 a(b__c) { 返回 b__c }\n函数 a__b(c) { 返回 c }\n变量 r = a(1) + a__b(2)').v('r')).toBe(3));
  it('后来新增的内置名字可以被自己的定义取代，旧卡带照常能用', () => {
    expect(exec('变量 每次 = 3, 较小 = 4\n函数 较大(a) { 每次 += 1\n 返回 a + 1 }\n变量 r = 每次 + 较大(较小)').v('r')).toBe(8);
    expect(exec('函数 f(相差, 每次) { 返回 相差 - 每次 }\n变量 r = f(9, 2)').v('r')).toBe(7);
  });
  it('起始值为负的计数循环', () => expect(exec('变量 n\n从 i = 0 - 1 到 5 { n += 1 }').v('n')).toBe(0));
});

describe('豆语：大变量', () => {
  // 与 JS 对照：两个操作数各取 8 位、16 位、常数三种写法
  const T: Record<string, (a: number, b: number) => number> = {
    '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => (b ? Math.trunc(a / b) : 65535), '%': (a, b) => (b ? a % b : a),
    '&': (a, b) => a & b, '|': (a, b) => a | b, '^': (a, b) => a ^ b, '<<': (a, b) => (b > 15 ? 0 : a << b), '>>': (a, b) => (b > 15 ? 0 : a >> b),
    '==': (a, b) => +(a === b), '!=': (a, b) => +(a !== b), '<': (a, b) => +(a < b), '>': (a, b) => +(a > b), '<=': (a, b) => +(a <= b), '>=': (a, b) => +(a >= b),
  };
  const nums = [0, 1, 7, 8, 9, 16, 200, 255, 256, 257, 1000, 4096, 32768, 40000, 65535];
  for (const [op, f] of Object.entries(T))
    it(`运算 ${op}`, () => {
      const src: string[] = ['大变量 a, b', '变量 p, q'], want: [string, number, string][] = [];
      const put = (e: string, v: number, why: string) => { const n = `r${want.length}`; src.push(`大变量 ${n} = ${e}`); want.push([n, v & 0xffff, why]); };
      for (const a of nums) {
        src.push(`a = ${a}`, `p = ${a & 255}`);
        for (const b of nums) {
          src.push(`b = ${b}`, `q = ${b & 255}`);
          put(`a ${op} b`, f(a, b), `${a} ${op} ${b}`);
          if (b || !'/%'.includes(op)) put(`a ${op} ${b}`, f(a, b), `${a} ${op} 常数 ${b}`);
          put(`${a} ${op} b`, f(a, b), `常数 ${a} ${op} ${b}`);
          put(`a ${op} q`, f(a, b & 255), `${a} ${op} 字节 ${b & 255}`);
          put(`p ${op} b`, f(a & 255, b), `字节 ${a & 255} ${op} ${b}`);
        }
        // 太长会放不下，分批运行
        const { w } = exec(src.join('\n'), 200);
        for (const [n, v, why] of want) expect(w(n), why).toBe(v);
        src.length = 2; want.length = 0;
      }
    });
  it('结果存进大变量时，字节之间的运算也不会绕回', () => {
    const { w, v } = exec('变量 a = 200, b = 100\n大变量 s = a + b, m = a * b, n = -a, k = ~a\n变量 t = a + b, lo = s\n大变量 嵌 = (a + b) * 3 - (s / (b - 98)) % 7');
    expect([w('s'), w('m'), w('n'), w('k'), v('t'), v('lo'), w('嵌')]).toEqual([300, 20000, 65336, 65335, 44, 44, 897]);
  });
  it('取反的常数按 16 位计算', () => expect(exec('大变量 s = 0x1234\ns = s & ~4\n变量 b = 0xff & ~4').w('s')).toBe(0x1230));
  it('复合赋值、条件、循环', () => {
    const { w, v } = exec(`大变量 s, i, 圈
变量 r, e
重复 200 次 { s += 7 }
如果 s { r += 1 }
如果 非 s { r += 100 }
s -= 1400
如果 s { r += 100 } 否则 { r += 1 }
s = 256
如果 s 且 s > 255 且 s <= 256 { r += 1 }
从 i = 250 到 1000 { e += 1; 如果 i == 999 { 跳出 } }
s = 700
重复 s 次 { 圈 += 1 }`, 60);
    expect([v('r'), v('e'), w('i'), w('圈')]).toEqual([3, 750 & 255, 999, 700]);
  });
  it('参数、局部变量和返回值', () => {
    const { w, v } = exec(`大变量 总 = 1000
函数 加(大变量 n, k) { 大变量 t = n + k
 返回 t }
函数 翻倍(大变量 n) { 返回 加(n, 0) * 2 }
函数 低(大变量 n) { 返回 n > 999 }
总 = 加(加(总, 200), 低(总)) + 翻倍(300)
变量 小 = 加(256, 5)`);
    expect(w('总')).toBe(1801);
    expect(v('小')).toBe(5);
  });
  it('用大变量当地址', () => {
    const { m, v } = exec('大变量 p = 300\n内存[RAM + 0x800 + p] = 9\n内存[p + 0xe000] = p / 100\n变量 r = 内存[0xd800 + p]');
    expect([m.mem[0xd800 + 300], m.mem[0xe000 + 300], v('r')]).toEqual([9, 3, 9]);
  });
  it('存大数与读大数', () => {
    const { m, w } = exec('大变量 s = 12345, t, u\n变量 i = 5\n存大数(0, s)\n存大数(i, s + 1)\nt = 读大数(i)\nu = 读大数(0) + 读大数(3 + 2)');
    expect([m.mem[0xc680], m.mem[0xc681], w('t'), w('u')]).toEqual([12345 & 255, 12345 >> 8, 12346, 24691]);
  });
  it('写数画出全部数位，与写字一致', () => {
    for (const n of [0, 9, 10, 100, 999, 1000, 10203, 40000, 65535]) {
      const a = exec(`大变量 s = ${n}\n写数(3, 4, s, 5)`).m, b = exec(`写字(3, 4, "${n}", 5)`).m;
      expect(a.mem.slice(0x8000, 0xa000).join(), String(n)).toBe(b.mem.slice(0x8000, 0xa000).join());
    }
  });
  it('报错', () => {
    expect(err('变量 x = 300')).toMatch(/大变量/);
    expect(err('大变量 x = 70000')).toMatch(/0–65535/);
    expect(err('大变量 x\nx = x / 0')).toMatch(/除以了 0/);
    expect(err('大变量 n = 300\n从 i = 0 到 n { }')).toMatch(/循环变量「i」/);
    expect(err('存大数(63, 1)')).toMatch(/0 到 62/);
    expect(err('函数 f() { 返回 f() }')).toMatch(/不支持递归/);
  });
  it('没有大变量的程序，不会多出 16 位代码', () => expect(compileDou('变量 a = 3\n写数(0, 0, a * a, 1)').asm).not.toMatch(/P0|大/));
});

describe('豆语：大数组', () => {
  const big = (r: ReturnType<typeof exec>, n: string, i: number) => {
    const s = r.r.symbols.get(n)!;
    return r.m.mem[s.value + i] | (r.m.mem[s.value + s.size! / 2 + i] << 8);
  };
  it('读写、复合赋值、常数与变量编号', () => {
    const r = exec(`大数组 a[5], b[3]
数组 小[3]
大变量 s
变量 k = 2, c = 200
a[0] = 1000
a[k] = a[0] * 3
a[k + 2] = a[k] + a[0] / 256
a[4] += 60000
b[2] = c + c
b[k - 1] = 0 - 90
小[1] = a[0]
s = b[1] + 100
变量 低 = a[2]
从 i = 0 到 4 { s += a[i] }`);
    expect([0, 1, 2, 3, 4].map((i) => big(r, 'a', i))).toEqual([1000, 0, 3000, 0, 63003]);
    expect([0, 1, 2].map((i) => big(r, 'b', i))).toEqual([0, 65446, 400]);
    expect([r.at('小', 0), r.at('小', 1), r.at('小', 2), r.v('低')]).toEqual([0, 1000 & 255, 0, 3000 & 255]);
    expect(r.w('s')).toBe((10 + 1000 + 3000 + 63003) & 0xffff);
  });
  it('256 格不会越界，也不会互相覆盖', () => {
    const r = exec('大数组 a[256]\n变量 尾 = 7\n从 i = 0 到 255 { a[i] = i * 257 }', 60);
    for (const i of [0, 1, 127, 128, 255]) expect(big(r, 'a', i)).toBe(i * 257);
    expect(r.v('尾')).toBe(7);
  });
  it('比较、条件、参数、返回值、写数', () => {
    const r = exec(`大数组 a[2]
变量 n, i = 1
大变量 t
函数 取(大变量 v) { 返回 v }
函数 第(k) { 返回 a[k] }
a[1] = 256
如果 a[i] { n += 1 }
如果 a[i] > 255 且 a[0] < a[1] { n += 2 }
t = 取(a[1]) + 第(i)
a[i] = 第(i) + 第(1)
写数(0, 0, a[i], 1)`);
    expect([r.v('n'), r.w('t'), big(r, 'a', 1), r.m.mem[0xc610]]).toEqual([3, 512, 512, 12]);
  });
  it('报错', () => {
    expect(err('大数组 a[3]\na[3] = 1')).toMatch(/编号应在 0 到 2/);
    expect(err('大数组 a[300]')).toMatch(/1 到 256/);
    expect(err('大数组 a')).toMatch(/大数组 名字\[个数\]/);
    expect(err('循环 { 大数组 a[3] }')).toMatch(/最外层/);
  });
});

describe('豆语：内置函数', () => {
  it('较大、较小、相差：8 位与 16 位', () => {
    const nums = [0, 1, 100, 255, 256, 1000, 65535];
    for (const a of nums) for (const b of nums) {
      const want = [Math.max(a, b), Math.min(a, b), Math.abs(a - b)];
      const r = exec(`大变量 a = ${a}, b = ${b}\n大变量 p = 较大(a, b), q = 较小(a, b), s = 相差(a, b)`);
      expect([r.w('p'), r.w('q'), r.w('s')], `${a},${b}`).toEqual(want);
      if (a > 255 || b > 255) continue;
      const t = exec(`变量 a = ${a}, b = ${b}\n变量 p = 较大(a, b), q = 较小(a, ${b}), s = 相差(${a}, b)`);
      expect([t.v('p'), t.v('q'), t.v('s')], `${a},${b}`).toEqual(want);
    }
    expect(exec('变量 a = 9, b = 4\n变量 r = 较小(较大(a, b), 相差(b, 20) + 1) * 2').v('r')).toBe(18);
  });
  it('相撞：与逐点比较的结果一致，边缘绕回也对', () => {
    const cells = (x: number, w: number) => new Set(Array.from({ length: w }, (_, i) => (x + i) & 255));
    const hit = (x1: number, w1: number, x2: number, w2: number) => { const s = cells(x1, w1); return [...cells(x2, w2)].some((v) => s.has(v)); };
    const src: string[] = ['数组 r[200]'], want: number[] = [];
    for (const [x, w] of [[0, 8], [250, 8], [60, 1], [100, 100]]) for (const [x2, w2] of [[0, 1], [7, 8], [8, 8], [252, 4], [61, 4], [53, 8], [52, 8], [200, 5], [199, 5]]) {
      src.push(`r[${want.length}] = 相撞(${x}, 10, ${w}, 8, ${x2}, 17, ${w2}, 8)`); want.push(+hit(x, w, x2, w2));
      src.push(`r[${want.length}] = 相撞(${x2}, ${x}, ${w2}, ${w}, ${x2}, ${x2}, 3, ${w2})`); want.push(+hit(x, w, x2, w2));
      src.push(`r[${want.length}] = 相撞(${x}, 10, ${w}, 8, ${x2}, 18, ${w2}, 8)`); want.push(0);
    }
    const { at } = exec(src.join('\n'));
    expect(want.map((_, i) => at('r', i))).toEqual(want);
  });
  it('存档与读档', () => {
    const { m, v } = exec('变量 i = 3\n存档(0, 77)\n存档(i, 88)\n存档(i + 64, 读档(i) + 1)\n变量 a = 读档(0), b = 读档(i)');
    expect([v('a'), v('b'), m.mem[0xc680], m.mem[0xc683]]).toEqual([77, 89, 77, 89]);
  });
  it('画图', () => {
    const { m, v } = exec('清屏(3)\n方块(10, 10, 5, 5, 7)\n画点(2, 3, 9)\n画线(0, 100, 9, 100, 4)\n变量 c = 取点(12, 12)\n画点(取点(2, 3), 取点(0, 0), 6)');
    expect([getPixel(m.mem, 0, 0), getPixel(m.mem, 2, 3), getPixel(m.mem, 5, 100), v('c'), getPixel(m.mem, 9, 3)]).toEqual([3, 9, 4, 7, 6]);
  });
  it('写数不带前导零', () => {
    const wide = (n: number) => exec(`写数(0, 0, ${n}, 1)`).m.mem[0xc610];
    expect([wide(0), wide(7), wide(42), wide(100), wide(205)]).toEqual([4, 4, 8, 12, 12]);
  });
  it('精灵、颜色、地图、音符', () => {
    const { m } = exec('变量 n = 2\n精灵(1, 5, 6, 7, 1)\n精灵(n, 8, 9, 10, 3)\n颜色(n, 11, 12, 13)\n铺图(3, 20, 99)\n变量 g = 看图(3, 20)\n铺图(4, 0, g + 1)\n音符(1, 69, 15, 0)\n写字(1, 1, "A;B", 2)');
    expect([...m.mem.slice(0xc404, 0xc40c)]).toEqual([5, 6, 7, 1, 8, 9, 10, 3]);
    expect([...m.mem.slice(0xc506, 0xc509)]).toEqual([11, 12, 13]);
    expect(m.mem[0xc000 + 20 * 32 + 3]).toBe(99);
    expect(m.mem[0xc004]).toBe(100);
    expect(m.sound().slice(3, 5)).toEqual([440, 15]);
  });
  it('按键', () => {
    const src = '变量 r\n如果 按住(左) { r = 1 }\n如果 刚按(A键) 且 非 按住(右) { r += 2 }';
    expect(exec(src, 5, (m) => m.setInput(4 | 16, 0)).v('r')).toBe(3);
  });
  it('随机数不越界', () => {
    const { at } = exec('数组 a[100]\n从 i = 0 到 99 { a[i] = 随机(10) }');
    const s = new Set(Array.from({ length: 100 }, (_, i) => at('a', i)));
    expect(Math.max(...s)).toBe(9);
    expect(s.size).toBe(10);
  });
});

describe('豆语：错误信息', () => {
  const t: [string, RegExp][] = [
    ['变量 x\nx = yy', /没有「yy」/],
    ['变量 速度\n速渡 = 1', /你是不是想写「速度」/],
    ['清屏()', /需要 1 个参数（颜色）/],
    ['如果x > 1 { }', /留一个空格/],
    ['变量 x = 300', /超出了一个字节/],
    ['循环 {\n等待', /没有找到配对/],
    ['函数 f() { f() }', /不支持递归/],
    ['函数 a() { b() }\n函数 b() { a() }', /不支持递归/],
    ['跳出', /只能写在循环里/],
    ['数组 a[3]\na[3] = 1', /编号应在 0 到 2/],
    ['数组 a[3]\n变量 x = a', /要写成 a\[编号\]/],
    ['写字(1, 1, "豆腐", 1)', /字库里没有/],
    ['变量 x = 清屏(1)', /不会得到一个值/],
    ['变量 x\nx + 1', /没有使用/],
    ['变量 如果', /关键字/],
    ['变量 x, x', /已经定义过/],
    ['变量 x = 5 / 0', /除以了 0/],
    ['左 = 3', /常量，不能改变/],
    ['变量 x = (1 + 2', /右括号/],
    ['数组 a[2] = 1, 2, 3', /只有 2 格，却给了 3 个初值/],
    ['数组 a[]', /要写个数/],
    ['数组 a[] = 1, 300', /超出了一个字节/],
    ['重复 70000 次 { }', /0–65535/],
  ];
  for (const [s, re] of t) it(s.replace(/\n/g, ' ⏎ '), () => expect(err(s)).toMatch(re));
  it('一处写错不会让后面跟着报错', () => {
    const lines = (s: string) => compileDou(s).errors.map((e) => e.line);
    expect(lines('变量 x\n函数 f() {\n  x = )\n  返回 1\n}\n循环 {\n  x = ]\n  等待\n}')).toEqual([3, 7]);
    expect(lines('变量 x\n循环 {\n  如果 x 9 { x = 1 }\n  如果 x { x = ) }\n  等待\n}')).toEqual([3, 4]);
    expect(lines('变量 x\nx = @\nx = 1\nx = "a')).toEqual([2, 4]);
    expect(lines('循环 {\n  x = )')).toEqual([2]);
  });
  it('与 JS 对象自带属性同名也没关系', () => expect(exec('变量 constructor = 3, toString = 4').v('toString')).toBe(4));
  it('一次报出多处，行号正确', () => {
    expect(compileDou('变量 x\nx = p\n变量 y = 1\ny = q').errors.map((e) => e.line)).toEqual([2, 4]);
    expect(compileDou('变量 x = )\n变量 y = ]').errors.map((e) => e.line)).toEqual([1, 2]);
  });
});

it('数组初值：推算个数、换行、式子、补零', () => {
  const r = exec('变量 k = 7\n数组 甲[] = 3, k + 1,\n  5\n数组 乙[4] = 9, 8\n大数组 丙[] = 300, 0 - 1, k * 100\n函数 f() { 返回 甲[1] }\n变量 和 = f() + 乙[1]');
  expect([0, 1, 2].map((i) => r.at('甲', i))).toEqual([3, 8, 5]);
  expect([0, 1, 2, 3].map((i) => r.at('乙', i))).toEqual([9, 8, 0, 0]);
  expect(r.r.symbols.get('甲')!.size).toBe(3);
  expect([0, 1, 2].map((i) => r.at('丙', i) | (r.at('丙', i + 3) << 8))).toEqual([300, 65535, 700]);
  expect(r.v('和')).toBe(16);
});
it('重复与写数可以直接用大于 255 的数字', () => {
  expect(exec('大变量 n\n重复 300 次 { n += 1 }').w('n')).toBe(300);
  const a = exec('写数(0, 0, 65535, 7)').m, b = exec('写字(0, 0, "65535", 7)').m;
  expect(a.mem.slice(0x8000, 0xa000)).toEqual(b.mem.slice(0x8000, 0xa000));
});
it('行号对照：断点落在豆语的行上', () => {
  const r = compileCart({ lang: 'dou', source: '变量 x\n\nx = 5\nx = 6' });
  expect([...r.lineAddr.keys()]).toEqual([3, 4]);
  const m = new Machine();
  m.load({ chunks: r.chunks });
  m.breakpoints.add(r.lineAddr.get(4)!);
  expect(m.runFrame()).toBe('break');
  expect(m.mem[r.symbols.get('x')!.value]).toBe(5);
});
