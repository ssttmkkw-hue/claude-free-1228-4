import { afterAll, describe, expect, it } from 'vitest';
import { OPS, MN_INFO, MNEMONICS } from '../src/core/isa';
import { Cpu } from '../src/core/cpu';
import { flags, run, build } from './helpers';

/** 统计本文件里真正执行过的操作码，最后检查是否覆盖了全部指令 */
const seen = new Set<number>();
const step = Cpu.prototype.step;
Cpu.prototype.step = function () {
  seen.add((this as unknown as { bus: { read(a: number): number } }).bus.read(this.pc));
  return step.call(this);
};

/** [代码, 期望寄存器, 期望标志（可省略）] */
type Case = [string, Record<string, number>, string?];
const cases: Record<string, Case[]> = {
  传送: [
    ['MOV R0, 5\nMOV R1, R0', { R0: 5, R1: 5 }],
    ['MOV R3, -1', { R3: 255 }],
    ['MOV P1, 0x1234\nMOV P2, P1', { R2: 0x34, R3: 0x12, R4: 0x34, R5: 0x12 }],
    ['MOV R0, 1\nMOV R7, 2\nSWAP R0, R7', { R0: 2, R7: 1 }],
    ['MOV R0, 9\nPUSH R0\nMOV R0, 1\nPOP R1', { R0: 1, R1: 9 }],
    ['MOV P0, 0xABCD\nPUSH P0\nPOP P3', { R6: 0xcd, R7: 0xab }],
  ],
  内存: [
    ['MOV R0, 7\nST [RAM], R0\nLD R1, [RAM]', { R1: 7 }],
    ['MOV P1, RAM\nMOV R0, 8\nST [P1], R0\nLD R1, [P1]', { R1: 8, R2: 0 }],
    ['MOV P1, RAM\nMOV R0, 8\nST [P1+200], R0\nLD R1, [P1+200]\nLD R4, [RAM+200]', { R1: 8, R4: 8 }],
    ['MOV P1, RAM\nMOV R0, 3\nST [P1+], R0\nMOV P1, RAM\nLD R1, [P1+]', { R1: 3, R2: 1, R3: 0xd0 }],
    ['MOV R5, 4\nMOV R0, 6\nST [RAM+R5], R0\nLD R1, [RAM+R5]\nLD R2, [RAM+4]', { R1: 6, R2: 6 }],
    ['MOV P0, 0xBEEF\nST [RAM], P0\nLD P1, [RAM]', { R2: 0xef, R3: 0xbe }],
    ['MOV P3, RAM\nMOV P0, 0xBEEF\nST [P3], P0\nLD P2, [P3]', { R4: 0xef, R5: 0xbe }],
  ],
  加减: [
    ['MOV R0, 200\nADD R0, 100', { R0: 44 }, 'C'],
    ['MOV R0, 128\nMOV R1, 128\nADD R0, R1', { R0: 0 }, 'ZC'],
    ['MOV R0, 255\nADD R0, 1\nMOV R1, 0\nADC R1, 0', { R1: 1 }, ''],
    ['MOV R0, 255\nMOV R1, 1\nADD R0, R1\nMOV R2, 5\nADC R2, R1', { R2: 7 }, ''],
    ['MOV R0, 3\nSUB R0, 5', { R0: 254 }, 'NC'],
    ['MOV R0, 5\nMOV R1, 5\nSUB R0, R1', { R0: 0 }, 'Z'],
    ['MOV R0, 0\nSUB R0, 1\nMOV R1, 10\nSBC R1, 3', { R1: 6 }, ''],
    ['MOV R0, 0\nSUB R0, 1\nMOV R1, 10\nMOV R2, 3\nSBC R1, R2', { R1: 6 }, ''],
    ['MOV R0, 3\nCMP R0, 9', { R0: 3 }, 'NC'],
    ['MOV R0, 9\nMOV R1, 9\nCMP R0, R1', { R0: 9 }, 'Z'],
    ['MOV P1, 0x01FF\nADD P1, 1', { R2: 0, R3: 2 }, ''],
    ['MOV P1, 0xFFFF\nMOV P2, 1\nADD P1, P2', { R2: 0, R3: 0 }, 'ZC'],
    ['MOV P1, 250\nMOV R0, 10\nADD P1, R0', { R2: 4, R3: 1 }, ''],
    ['MOV P1, 0x0100\nSUB P1, 1', { R2: 255, R3: 0 }, ''],
    ['MOV P1, 1\nMOV P2, 2\nSUB P1, P2', { R2: 255, R3: 255 }, 'NC'],
    ['MOV P1, 500\nCMP P1, 500', { R2: 244 }, 'Z'],
    ['MOV P1, 500\nMOV P2, 501\nCMP P1, P2', { R2: 244 }, 'NC'],
    ['MOV R0, 255\nINC R0', { R0: 0 }, 'Z'],
    ['MOV R0, 0\nDEC R0', { R0: 255 }, 'N'],
    ['MOV P0, 255\nINC P0', { R0: 0, R1: 1 }, ''],
    ['MOV P0, 256\nDEC P0', { R0: 255, R1: 0 }, ''],
    ['MOV R0, 1\nNEG R0', { R0: 255 }, 'N'],
  ],
  乘除: [
    ['MOV R0, 20\nMOV R1, 30\nMUL R0, R1', { R0: 88 }, 'C'],
    ['MOV R0, 20\nMOV R1, 30\nMULH R0, R1', { R0: 2 }, ''],
    ['MOV R0, 100\nMOV R1, 7\nDIV R0, R1', { R0: 14 }, ''],
    ['MOV R0, 100\nMOV R1, 7\nMOD R0, R1', { R0: 2 }, ''],
    ['MOV R0, 100\nMOV R1, 0\nDIV R0, R1', { R0: 255 }, 'NC'],
    ['MOV R0, 100\nMOV R1, 0\nMOD R0, R1', { R0: 100 }, 'C'],
  ],
  逻辑: [
    ['MOV R0, 0b1100\nAND R0, 0b1010', { R0: 0b1000 }, ''],
    ['MOV R0, 12\nMOV R1, 3\nAND R0, R1', { R0: 0 }, 'Z'],
    ['MOV R0, 12\nOR R0, 3', { R0: 15 }, ''],
    ['MOV R0, 128\nMOV R1, 1\nOR R0, R1', { R0: 129 }, 'N'],
    ['MOV R0, 15\nXOR R0, 5', { R0: 10 }, ''],
    ['MOV R0, 15\nXOR R0, R0', { R0: 0 }, 'Z'],
    ['MOV R0, 0x0F\nNOT R0', { R0: 0xf0 }, 'N'],
    ['MOV R0, 6\nTST R0, 1', { R0: 6 }, 'Z'],
    ['MOV R0, 6\nMOV R1, 2\nTST R0, R1', { R0: 6 }, ''],
  ],
  移位: [
    ['MOV R0, 0x81\nSHL R0, 1', { R0: 2 }, 'C'],
    ['MOV R0, 1\nMOV R1, 7\nSHL R0, R1', { R0: 128 }, 'N'],
    ['MOV R0, 0x81\nSHR R0, 1', { R0: 0x40 }, 'C'],
    ['MOV R0, 0x80\nMOV R1, 200\nSHR R0, R1', { R0: 0 }, 'Z'],
    ['MOV R0, 0x80\nSAR R0, 2', { R0: 0xe0 }, 'N'],
    ['MOV R0, 0x40\nMOV R1, 2\nSAR R0, R1', { R0: 0x10 }, ''],
    ['MOV R0, 0x81\nROL R0, 1', { R0: 3 }, 'C'],
    ['MOV R0, 0x81\nMOV R1, 9\nROL R0, R1', { R0: 3 }, 'C'],
    ['MOV R0, 0x01\nROR R0, 1', { R0: 0x80 }, 'NC'],
    ['MOV R0, 0x10\nMOV R1, 4\nROR R0, R1', { R0: 1 }, ''],
  ],
  跳转: [
    ['JMP 过\nMOV R0, 1\n过:', { R0: 0 }],
    ['MOV P1, 过\nJMP P1\nMOV R0, 1\n过:', { R0: 0 }],
    ['MOV R0, 1\nSUB R0, 1\nJZ 过\nMOV R0, 9\n过:', { R0: 0 }],
    ['MOV R0, 1\nSUB R0, 1\nJNZ 过\nMOV R0, 9\n过:', { R0: 9 }],
    ['MOV R0, 1\nCMP R0, 2\nJC 过\nMOV R0, 9\n过:', { R0: 1 }],
    ['MOV R0, 1\nCMP R0, 2\nJNC 过\nMOV R0, 9\n过:', { R0: 9 }],
    ['MOV R0, 200\nTST R0, 255\nJN 过\nMOV R0, 9\n过:', { R0: 200 }],
    ['MOV R0, 200\nTST R0, 255\nJP 过\nMOV R0, 9\n过:', { R0: 9 }],
    ['MOV R1, 5\n环: INC R0\nDJNZ R1, 环', { R0: 5, R1: 0 }],
    ['CALL 子\nHLT\n子: MOV R0, 3\nRET', { R0: 3 }],
    ['MOV P1, 子\nCALL P1\nHLT\n子: MOV R0, 4\nRET', { R0: 4 }],
  ],
};

describe('每条指令', () => {
  for (const [g, list] of Object.entries(cases))
    describe(g, () => {
      for (const [src, regs, f] of list)
        it(src.replace(/\n/g, ' ; '), () => {
          const m = run(src);
          for (const [k, v] of Object.entries(regs)) expect(m.cpu.r[+k[1]], k).toBe(v);
          if (f !== undefined) expect(flags(m)).toBe(f);
        });
    });

  it('NOP 与周期计数', () => {
    const { m } = build('NOP\nMOV R0, 1\nMUL R0, R0\nHLT');
    m.stepInstruction(); expect(m.lineCycles).toBe(1);
    m.stepInstruction(); expect(m.lineCycles).toBe(3);
    m.stepInstruction(); expect(m.lineCycles).toBe(9);
  });
  it('RND 序列固定', () => {
    const src = 'RND R0\nRND R1\nRND R2';
    expect([...run(src).cpu.r]).toEqual([...run(src).cpu.r]);
    expect(new Set(run(src).cpu.r.slice(0, 3)).size).toBeGreaterThan(1);
  });
  it('WAIT 每帧恰好一次', () => {
    const { m } = build('环: WAIT\nINC R0\nJMP 环');
    for (let i = 0; i < 11; i++) m.runFrame();
    expect(m.cpu.r[0]).toBe(10);
  });
  it('BRK 让运行暂停', () => {
    const { m } = build('MOV R0, 1\nBRK\nMOV R0, 2\nHLT');
    expect(m.runFrame()).toBe('brk');
    expect(m.cpu.r[0]).toBe(1);
    m.runFrame();
    expect(m.cpu.r[0]).toBe(2);
  });
  it('EI / DI / RTI：行中断在正确的扫描线触发，且不打断 WAIT', () => {
    const { m } = build(`
      MOV P0, 处理
      ST [IRQVEC], P0
      MOV R0, 40
      ST [LINECMP], R0
      MOV R0, 1
      ST [IRQEN], R0
      EI
      MOV R6, 0
      环: WAIT
      INC R6
      CMP R6, 5
      JNZ 环
      DI
      停: WAIT
      JMP 停
      处理: LD R7, [LINE]
      INC R5
      RTI`);
    for (let i = 0; i < 12; i++) m.runFrame();
    expect(m.cpu.r[7]).toBe(40);
    expect(m.cpu.r[6]).toBe(5);
    expect(m.cpu.r[5]).toBe(5);
  });
  it('无效操作码报错停机', () => {
    const { m } = build('.byte 0xFF');
    expect(m.runFrame()).toBe('fault');
    expect(m.cpu.fault).toContain('不是有效指令');
  });
});

describe('指令表', () => {
  it('每条指令都有说明', () => {
    for (const mn of MNEMONICS) expect(MN_INFO[mn], mn).toBeTruthy();
    expect(Object.keys(MN_INFO).sort()).toEqual([...MNEMONICS].sort());
  });
  afterAll(() => {
    const missing = OPS.filter((d) => d && !seen.has(d.code)).map((d) => `${d!.mn} ${d!.ops}`);
    expect(missing).toEqual([]);
  });
});
