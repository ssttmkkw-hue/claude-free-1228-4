/** 把卡带源代码变成机器码。目前支持汇编。 */
import { assemble, type AsmResult } from './asm';
import type { Cart } from './cart';

export interface BuildResult extends AsmResult {
  /** 交给汇编器的文本 */
  asm: string;
}
export function compileCart(c: Pick<Cart, 'lang' | 'source'>): BuildResult {
  return { ...assemble(c.source), asm: c.source };
}
