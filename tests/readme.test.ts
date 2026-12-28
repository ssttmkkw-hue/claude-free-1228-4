/// <reference types="vite/client" />
import { expect, it } from 'vitest';
import readme from '../README.md?raw';
import { compileCart } from '../src/core/build';

it('README 里的豆语示例能编译', () => {
  const code = /```\r?\n(变量[\s\S]*?)```/.exec(readme)![1];
  expect(compileCart({ lang: 'dou', source: code }).errors).toEqual([]);
});
