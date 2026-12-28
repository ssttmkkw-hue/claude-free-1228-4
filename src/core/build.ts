/** 把卡带源代码变成机器码。汇编直接翻译；豆语先编译成汇编，再把行号对应回豆语。 */
import { assemble, type AsmResult, type AsmSymbol } from './asm';
import type { Cart } from './cart';
import { compileDou } from './dou';

export interface BuildResult extends AsmResult {
  /** 交给汇编器的文本 */
  asm: string;
  /** 豆语：汇编行 → 源代码行 */
  asmMap?: number[];
}
export function compileCart(c: Pick<Cart, 'lang' | 'source'>): BuildResult {
  if (c.lang !== 'dou') return { ...assemble(c.source), asm: c.source };
  const d = compileDou(c.source);
  const r = assemble(d.errors.length ? '' : d.asm);
  if (d.errors.length) return { ...r, ok: false, errors: d.errors, asm: '', asmMap: [] };
  const lineAddr = new Map<number, number>();
  const addrLine = new Map<number, number>();
  for (const [addr, line] of r.addrLine) {
    const l = d.map[line];
    if (!l) continue;
    addrLine.set(addr, l);
    lineAddr.set(l, Math.min(addr, lineAddr.get(l) ?? 65536));
  }
  const symbols = new Map<string, AsmSymbol>();
  for (const s of r.symbols.values()) {
    const name = d.names.get(s.name) ?? s.name;
    // 编译器自己的临时变量不显示
    symbols.set(name, { ...s, name, line: d.map[s.line] ?? 0, kind: s.kind === 'var' && !d.names.has(s.name) ? 'label' : s.kind, wide: d.wide.has(s.name) });
  }
  return { ...r, errors: r.errors.map((e) => ({ line: d.map[e.line] || 1, col: 0, len: 1, msg: `生成的汇编有误：${e.msg}` })), symbols, lineAddr, addrLine, asm: d.asm, asmMap: d.map };
}
