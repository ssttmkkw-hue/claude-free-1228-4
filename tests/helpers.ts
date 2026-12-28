import { assemble } from '../src/core/asm';
import { Machine } from '../src/core/machine';

export function build(src: string) {
  const r = assemble(src);
  if (!r.ok) throw new Error(r.errors.map((e) => `${e.line}: ${e.msg}`).join('\n'));
  const m = new Machine();
  m.load({ chunks: r.chunks });
  return { m, r };
}
/** 汇编并运行到 HLT，返回整机 */
export function run(src: string, frames = 5) {
  const { m, r } = build(src + '\n HLT');
  for (let i = 0; i < frames && !m.cpu.halted; i++) m.runFrame();
  if (m.cpu.fault) throw new Error(m.cpu.fault);
  if (!m.cpu.halted) throw new Error('程序没有停机');
  return Object.assign(m, { sym: (n: string) => r.symbols.get(n)!.value });
}
export const flags = (m: Machine) => (m.cpu.z ? 'Z' : '') + (m.cpu.n ? 'N' : '') + (m.cpu.c ? 'C' : '');
