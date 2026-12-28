import { describe, expect, it } from 'vitest';
import { compileCart } from '../src/core/build';
import { Machine } from '../src/core/machine';
import { breakAddrs, stepLine, stepOver } from '../src/core/stepper';
import { build } from './helpers';

const none = () => {};
function dou(source: string) {
  const r = compileCart({ lang: 'dou', source });
  expect(r.errors).toEqual([]);
  const m = new Machine();
  m.load({ chunks: r.chunks });
  return { m, r, line: () => r.addrLine.get(m.cpu.pc), go: (over = false) => { stepLine(m, r, none, over); return r.addrLine.get(m.cpu.pc); } };
}

describe('豆语单步', () => {
  const src = '变量 x\n函数 f() {\n  x += 1\n  返回 x\n}\nx = 5\nx = f() + 1\nx = 9';
  it('单步进入函数，越过则停在下一行', () => {
    const a = dou(src);
    expect([a.line(), a.go(), a.go(), a.go()]).toEqual([6, 7, 3, 4]);
    const b = dou(src);
    expect([b.go(), b.go(true)]).toEqual([7, 8]);
    expect(b.m.mem[b.r.symbols.get('x')!.value]).toBe(7);
  });
  it('越过时仍会停在函数里的断点', () => {
    const { m, r, go } = dou(src);
    go();
    m.breakpoints = breakAddrs([4], r.lineAddr);
    expect(go(true)).toBe(4);
  });
  it('「等待」一步走完，不必按两次', () => {
    const { m, go } = dou('变量 x\n等待\nx = 1\nx = 2');
    expect(go()).toBe(3);
    expect(m.frame).toBe(1);
    expect(go()).toBe(4);
  });
  it('越过不会返回的函数，也会很快停下', () => {
    const { m, r } = dou('函数 主() { 循环 { 等待 } }\n主()');
    expect(stepLine(m, r, none, true)).toBe('limit');
    expect(m.frame).toBeLessThan(200);
  });
});

it('汇编：越过 CALL；遇到不返回的子程序会停下', () => {
  const { m } = build('CALL 子\nHLT\n子: MOV R1, 7\nRET');
  expect(stepOver(m, none)).toBe('done');
  expect([m.cpu.pc, m.cpu.r[1]]).toEqual([3, 7]);
  const b = build('CALL 主\nHLT\n主: WAIT\nJMP 主').m;
  expect(stepOver(b, none)).toBe('limit');
  expect(b.frame).toBeLessThan(200);
});

it('断点打在标签、注释或空行上，会顺延到下一条指令', () => {
  const { m, r } = build('NOP\n\n; 说明\n环:\n  INC R0\n  JMP 环');
  expect([...breakAddrs([3, 4], r.lineAddr)]).toEqual([r.lineAddr.get(5)]);
  expect(breakAddrs([7], r.lineAddr).size).toBe(0);
  m.breakpoints = breakAddrs([4], r.lineAddr);
  expect(m.runFrame()).toBe('break');
});
