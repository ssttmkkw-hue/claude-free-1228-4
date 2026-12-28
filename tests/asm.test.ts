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
