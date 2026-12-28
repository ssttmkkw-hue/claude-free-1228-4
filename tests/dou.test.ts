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
  return { m, r, v: (n: string) => m.mem[r.symbols.get(n)!.value], at: (n: string, i: number) => m.mem[r.symbols.get(n)!.value + i] };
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
  it('起始值为负的计数循环', () => expect(exec('变量 n\n从 i = 0 - 1 到 5 { n += 1 }').v('n')).toBe(0));
});

describe('豆语：内置函数', () => {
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

it('行号对照：断点落在豆语的行上', () => {
  const r = compileCart({ lang: 'dou', source: '变量 x\n\nx = 5\nx = 6' });
  expect([...r.lineAddr.keys()]).toEqual([3, 4]);
  const m = new Machine();
  m.load({ chunks: r.chunks });
  m.breakpoints.add(r.lineAddr.get(4)!);
  expect(m.runFrame()).toBe('break');
  expect(m.mem[r.symbols.get('x')!.value]).toBe(5);
});
