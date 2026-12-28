/// <reference types="vite/client" />
import { expect, it } from 'vitest';
import doc from '../docs/规格书.md?raw';
import { manual } from '../src/content/manual';

it('docs/规格书.md 与源代码同步（不同步时运行 npm run docs）', () => {
  expect(doc.replace(/\r/g, '')).toBe(manual().trim() + '\n');
});
