// 由源代码生成 docs/规格书.md
import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';
const s = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { manual } = await s.ssrLoadModule('/src/content/manual.ts');
writeFileSync(new URL('../docs/规格书.md', import.meta.url), manual().trim() + '\n');
await s.close();
console.log('已生成 docs/规格书.md');
