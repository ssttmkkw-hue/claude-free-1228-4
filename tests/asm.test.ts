import { describe, expect, it } from 'vitest';
import { assemble, disasm } from '../src/core/asm';
import { OPS } from '../src/core/isa';

const bytes = (src: string) => {
  const r = assemble(src);
  expect(r.errors).toEqual([]);
  return [...(r.chunks[0]?.data ?? [])];
};
const err = (src: string) => {
  const r = assemble(src);
  expect(r.ok).toBe(false);
  return r.errors[0];
};

describe('汇编器', () => {
  it('标签可以先用后定义', () => expect(bytes('JMP 尾\nNOP\n尾: HLT')).toEqual([0x80, 4, 0, 1, 0]));
  it('局部标签各归各', () => expect(bytes('甲:\n.x: JMP .x\n乙:\n.x: JMP .x')).toEqual([0x80, 0, 0, 0x80, 3, 0]));
  it('表达式与优先级', () => {
    expect(bytes('.byte 1+2*3, (1+2)*3, 7/2, 7%4, 1<<4|1, ~0&15, -1')).toEqual([7, 9, 3, 3, 17, 15, 255]);
    expect(bytes('.byte lo(0x1234), hi(0x1234), $1F, %101, 0b11, \'A\'')).toEqual([0x34, 0x12, 31, 5, 3, 65]);
  });
  it('$ 是当前地址', () => expect(bytes('NOP\nJMP $')).toEqual([1, 0x80, 1, 0]));
  it('常量可以引用后面的常量', () => expect(bytes('甲 = 乙 + 1\n.byte 甲\n乙 = 4')).toEqual([5]));
  it('.equ .word .fill .pix 字符串', () => {
    expect(bytes('.equ N, 2\n.word 0x1234\n.fill N, 9\n.pix "1.F2"\n.byte "Hi", 0')).toEqual([0x34, 0x12, 9, 9, 0x10, 0xf2, 72, 105, 0]);
  });
  it('.data 与 .var 各有位置', () => {
    const r = assemble('.var a\n.var b, 3\n.var c\nHLT\n.data\nd: .byte 1');
    const v = (n: string) => r.symbols.get(n)!.value;
    expect([v('a'), v('b'), v('c'), v('d')]).toEqual([0xd000, 0xd001, 0xd004, 0x4000]);
  });
  it('大小写不敏感，接受中文标点和别名', () => {
    expect(bytes('mov r1，5；注释\n甲：jne 甲')).toEqual([0x11, 0x10, 5, 0x83, 3, 0]);
  });
  it('行号与地址互查', () => {
    const r = assemble('NOP\n\nMOV R0, 1\nHLT');
    expect(r.lineAddr.get(3)).toBe(1);
    expect(r.addrLine.get(4)).toBe(4);
  });
});

describe('错误信息', () => {
  const table: [string, string, RegExp][] = [
    ['未知指令带猜测', 'MVO R0, 1', /没有「MVO」这条指令.*MOV/],
    ['未知标签带猜测', '开始: JMP 开始吧', /找不到「开始吧」.*开始/],
    ['数值越界', 'MOV R0, 300', /300 超出 8 位/],
    ['操作数个数', 'MOV R0', /需要 2 个操作数.*写了 1 个/],
    ['操作数类型', 'INC 5', /INC 不支持.*INC R/],
    ['重复定义', '甲:\n甲:', /重复定义，第 1 行/],
    ['占用指令名', 'add: NOP', /指令的名字/],
    ['占用硬件名', 'PAD: NOP', /硬件名字/],
    ['循环定义', '甲 = 乙\n乙 = 甲', /绕了一圈/],
    ['内容重叠', 'NOP\n.org 0\nNOP', /与第 1 行.*重叠/],
    ['字符串未闭合', '.byte "abc', /右引号/],
    ['中文字符串', '.byte "豆"', /字库里没有/],
    ['缺括号', 'LD R0, [RAM', /右方括号/],
    ['用单寄存器寻址', 'LD R0, [R1]', /寄存器对/],
    ['除以零', '.byte 1/0', /除以了 0/],
    ['多余内容', 'NOP 5', /NOP/],
    ['缺逗号', 'MOV R0 5', /逗号/],
    ['奇数像素', '.pix "123"', /偶数/],
    ['未知伪指令', '.bite 1', /\.bite.*byte/],
    ['孤立局部标签', '.x: NOP', /普通标签之后/],
  ];
  for (const [name, src, re] of table) it(name, () => expect(err(src).msg).toMatch(re));
  it('定位到行列，并一次报出多处', () => {
    const r = assemble('NOP\n  MOV R0, 999\nNOP\n  FOO');
    expect(r.errors.map((e) => [e.line, e.col, e.len])).toEqual([[2, 10, 3], [4, 2, 3]]);
  });
});

it('反汇编后再汇编，字节不变（全部指令）', () => {
  for (const d of OPS) {
    if (!d) continue;
    const code = [d.code, ...(d.size === 4 ? [0x12, 0x34, 0x56] : d.size === 3 ? (d.ops.includes('i8') || d.ops.includes('mPo') ? [0x12, 7] : [0x34, 0x56]) : d.size === 2 ? [d.ops.length > 1 ? 0x12 : 0x10] : [])];
    if (d.ops.filter((o) => !['i8', 'i16', 'mA'].includes(o)).length === 1 && d.size > 1) code[1] = 0x10;
    if (d.size === 3 && d.ops.length === 1) { code[1] = 0x34; code[2] = 0x56; }
    const t = disasm((a) => code[a] ?? 0, 0);
    expect(t.size).toBe(code.length);
    expect(bytes(t.text), t.text).toEqual(code);
  }
});

describe('宏', () => {
  const same = (a: string, b: string) => expect(bytes(a)).toEqual(bytes(b));
  it('代入参数，可以先用后定义、互相嵌套', () => {
    same('设 GX, 5\n.macro 设 地址, 值\n MOV R0, 值\n ST [地址], R0\n.endm', 'MOV R0, 5\nST [GX], R0');
    same('.macro 甲 x\n MOV R1, x\n.endm\n.macro 乙 x\n 甲 x\n 甲 x+1\n.endm\n乙 3', 'MOV R1, 3\nMOV R1, 4');
    same('.MACRO 清\n MOV R0, 0\n.ENDM\n清\n清', 'MOV R0, 0\nMOV R0, 0');
  });
  it('参数可以是寄存器、寻址方式和带逗号的括号；算式不改变先后顺序', () => {
    same('.macro 取 r, 从\n LD r, 从\n.endm\n取 R3, [P1+4]\n取 R2，[RAM+R1]', 'LD R3, [P1+4]\nLD R2, [RAM+R1]');
    same('.macro 倍 n\n MOV R0, n * 2\n.endm\n倍 1 + 2', 'MOV R0, 6');
  });
  it('局部标签互不冲突，参数里的局部标签属于调用处', () => {
    same('.macro 等 n\n MOV R7, n\n.x: WAIT\n DJNZ R7, .x\n.endm\n等 1\n等 2', 'MOV R7, 1\na: WAIT\nDJNZ R7, a\nMOV R7, 2\nb: WAIT\nDJNZ R7, b');
    same('.macro 跳 去\n.x: JMP 去\n.endm\n主:\n NOP\n.x: NOP\n 跳 .x\n JMP .x', '主: NOP\nx: NOP\nJMP x\nJMP x');
  });
  it('不改字符串和注释里的字', () => same('.macro 字 x\n .byte "x", x ; x\n.endm\n字 5', '.byte "x", 5'));
  it('行号落在使用宏的那一行', () => {
    const r = assemble('.macro 二\n NOP\n NOP\n.endm\nHLT\n二');
    expect([...r.addrLine]).toEqual([[0, 5], [1, 6], [2, 6]]);
  });
  const bad: [string, RegExp, number][] = [
    ['.macro 甲 x\n NOP\n.endm\n甲', /需要 1 个参数（x），这里给了 0 个/, 4],
    ['.macro 甲\n NOP', /没有找到配对的 .endm/, 1],
    ['NOP\n.endm', /没有配对的 .macro/, 2],
    ['.macro 甲\n 甲\n.endm\n甲', /不能用到自己/, 4],
    ['.macro 甲 x\n MOV R0, x\n.endm\nNOP\n甲 999', /宏「甲」展开到第 2 行时出错：.*999/, 5],
    ['.macro MOV\n.endm', /不能用作宏/, 1],
    ['.macro 甲\n.endm\n.macro 甲\n.endm', /第 1 行已经有了/, 3],
    ['.macro 甲 x y\n NOP\n.endm', /逗号隔开/, 1],
    ['.macro 甲 x\n NOP\n.endm\n甲 1,', /是空的|这里给了 2 个/, 4],
    ['.macro 画方块\n.endm\n画方决', /你是不是想写「画方块」/, 3],
  ];
  for (const [src, re, line] of bad) it('报错：' + src.replace(/\n/g, ' ⏎ '), () => {
    const r = assemble(src);
    expect(r.errors.map((e) => e.line)).toEqual([line]);
    expect(r.errors[0].msg).toMatch(re);
  });
});
