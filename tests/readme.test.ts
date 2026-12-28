/// <reference types="vite/client" />
import { expect, it } from 'vitest';
import readme from '../README.md?raw';
import { manual } from '../src/content/manual';
import { compileCart } from '../src/core/build';

it('README 里的豆语示例能编译', () => {
  const all = [...readme.matchAll(/```\r?\n((?:大?变量|数组)[\s\S]*?)```/g)];
  expect(all.length).toBe(4);
  for (const [, source] of all) expect(compileCart({ lang: 'dou', source }).errors).toEqual([]);
});

it('手册里的宏示例能汇编', () => {
  const [, source] = /```\n(\.macro[\s\S]*?)```/.exec(manual())!;
  expect(compileCart({ lang: 'asm', source }).errors).toEqual([]);
});

it('手册里的豆语示例能编译', () => {
  const all = [...manual().matchAll(/```\n((?:变量 x = 60, 敌X|大变量|大数组|常量 速度)[\s\S]*?)```/g)];
  expect(all.length).toBe(4);
  for (const [, source] of all) expect(compileCart({ lang: 'dou', source }).errors).toEqual([]);
});
