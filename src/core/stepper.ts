/** 单步与越过：调试器的行走逻辑，不依赖界面，可直接测试 */
import type { Machine } from './machine';

export interface LineInfo {
  lineAddr: Map<number, number>;
  addrLine: Map<number, number>;
}
export type StepResult = 'done' | 'limit';

/** 最多走这么久。被越过的函数可能就是游戏主循环，永远不会返回，不设上限页面会卡死 */
const MAX_FRAMES = 120;
const MAX_STEPS = 1e6;

/** 栈里有多少字节 */
const depth = (m: Machine) => (65536 - m.cpu.sp) & 0xffff;

/** feed：每条指令之前调用，用来在新的一帧写入按键 */
function until(m: Machine, feed: () => void, there: () => boolean): StepResult {
  const end = m.frame + MAX_FRAMES;
  for (let i = 0; i < MAX_STEPS && m.frame < end; i++) {
    feed();
    m.stepInstruction();
    if (m.cpu.halted || there()) return 'done';
  }
  return 'limit';
}

/** 走到下一行源代码。over 为真时不进入函数，但仍会停在函数里的断点上 */
export function stepLine(m: Machine, at: LineInfo, feed: () => void, over = false): StepResult {
  const from = at.addrLine.get(m.cpu.pc);
  const deep = depth(m);
  return until(m, feed, () => {
    const { pc, waiting } = m.cpu;
    if (waiting) return false; // 「等待」要等到下一帧才算走完
    if (over && depth(m) > deep) return m.breakpoints.has(pc);
    const l = at.addrLine.get(pc);
    return l !== undefined && (l !== from || pc === at.lineAddr.get(l));
  });
}

/** 把整个 CALL 当作一条指令 */
export function stepOver(m: Machine, feed: () => void): StepResult {
  const op = m.mem[m.cpu.pc];
  if (op !== 0x89 && op !== 0x8a) {
    feed();
    m.stepInstruction();
    return 'done';
  }
  const target = (m.cpu.pc + (op === 0x89 ? 3 : 2)) & 0xffff;
  const { sp } = m.cpu;
  return until(m, feed, () => (m.cpu.pc === target && m.cpu.sp === sp) || m.breakpoints.has(m.cpu.pc));
}

/**
 * 断点所在行 → 地址。标签、注释、空行本身不产生指令，
 * 断点顺延到后面第一行有指令的代码，否则它永远不会触发。
 */
export function breakAddrs(lines: number[], lineAddr: Map<number, number>): Set<number> {
  const known = [...lineAddr.keys()].sort((a, b) => a - b);
  const out = new Set<number>();
  for (const l of lines) {
    const k = known.find((x) => x >= l);
    if (k !== undefined) out.add(lineAddr.get(k)!);
  }
  return out;
}
