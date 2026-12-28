/**
 * CHIP-8 核心：1977 年的公开虚拟机规格，35 条指令，4KB 内存，64×32 单色屏幕。
 * 与 TOFU-8 共用同样的设计：零依赖、确定性、按帧推进，用来验证这套架构换一台机器也成立。
 */
export const CW = 64;
export const CH = 32;

const FONT = [
  0xf0, 0x90, 0x90, 0x90, 0xf0, 0x20, 0x60, 0x20, 0x20, 0x70, 0xf0, 0x10, 0xf0, 0x80, 0xf0, 0xf0, 0x10, 0xf0, 0x10, 0xf0,
  0x90, 0x90, 0xf0, 0x10, 0x10, 0xf0, 0x80, 0xf0, 0x10, 0xf0, 0xf0, 0x80, 0xf0, 0x90, 0xf0, 0xf0, 0x10, 0x20, 0x40, 0x40,
  0xf0, 0x90, 0xf0, 0x90, 0xf0, 0xf0, 0x90, 0xf0, 0x10, 0xf0, 0xf0, 0x90, 0xf0, 0x90, 0x90, 0xe0, 0x90, 0xe0, 0x90, 0xe0,
  0xf0, 0x80, 0x80, 0x80, 0xf0, 0xe0, 0x90, 0x90, 0x90, 0xe0, 0xf0, 0x80, 0xf0, 0x80, 0xf0, 0xf0, 0x80, 0xf0, 0x80, 0x80,
];

export interface Quirks {
  /** 8XY6/8XYE 先把 VY 复制到 VX（1977 原版行为） */
  shiftVy: boolean;
  /** FX55/FX65 执行后 I 会前进（原版行为） */
  moveI: boolean;
  /** 8XY1/2/3 把 VF 清零（原版行为） */
  resetVf: boolean;
}
export const CLASSIC: Quirks = { shiftVy: true, moveI: true, resetVf: true };
export const MODERN: Quirks = { shiftVy: false, moveI: false, resetVf: false };

export class Chip8 {
  mem = new Uint8Array(4096);
  v = new Uint8Array(16);
  i = 0;
  pc = 0x200;
  stack: number[] = [];
  delay = 0;
  sound = 0;
  screen = new Uint8Array(CW * CH);
  keys = 0;
  fault = '';
  private seed = 0x70f08;
  private waitKey = -1;

  constructor(public quirks: Quirks = CLASSIC) {}

  load(rom: Uint8Array) {
    if (rom.length > 4096 - 0x200) throw new Error('程序太大，CHIP-8 最多装得下 3584 字节');
    this.mem.fill(0);
    this.mem.set(FONT, 0x50);
    this.mem.set(rom, 0x200);
    this.v.fill(0);
    this.screen.fill(0);
    this.i = this.delay = this.sound = this.keys = 0;
    this.pc = 0x200;
    this.stack = [];
    this.fault = '';
    this.seed = 0x70f08;
    this.waitKey = -1;
  }

  /** 运行一帧：先走定时器，再执行 n 条指令 */
  frame(n: number) {
    if (this.delay) this.delay--;
    if (this.sound) this.sound--;
    for (let k = 0; k < n && !this.fault; k++) this.step();
  }

  private flag(x: number, value: number, f: boolean) {
    this.v[x] = value;
    this.v[15] = f ? 1 : 0; // 最后写 VF：X 为 F 时以标志为准
  }

  step() {
    const { mem, v } = this;
    const at = this.pc;
    const op = (mem[at & 4095] << 8) | mem[(at + 1) & 4095];
    this.pc = (at + 2) & 4095;
    const x = (op >> 8) & 15, y = (op >> 4) & 15, n = op & 15, nn = op & 255, nnn = op & 4095;
    const skip = (c: boolean) => { if (c) this.pc = (this.pc + 2) & 4095; };
    const bad = () => {
      this.fault = `地址 0x${at.toString(16).toUpperCase()}：无法识别的指令 ${op.toString(16).toUpperCase().padStart(4, '0')}`;
      this.pc = at;
    };
    switch (op >> 12) {
      case 0:
        if (op === 0x00e0) this.screen.fill(0);
        else if (op === 0x00ee) {
          const r = this.stack.pop();
          if (r === undefined) bad();
          else this.pc = r;
        } else bad();
        break;
      case 1: this.pc = nnn; break;
      case 2:
        if (this.stack.length >= 16) { this.fault = '子程序嵌套超过 16 层'; break; }
        this.stack.push(this.pc);
        this.pc = nnn;
        break;
      case 3: skip(v[x] === nn); break;
      case 4: skip(v[x] !== nn); break;
      case 5: if (n) bad(); else skip(v[x] === v[y]); break;
      case 6: v[x] = nn; break;
      case 7: v[x] += nn; break;
      case 8: {
        const a = v[x], b = v[y];
        const src = this.quirks.shiftVy ? b : a;
        switch (n) {
          case 0: v[x] = b; break;
          case 1: case 2: case 3:
            v[x] = n === 1 ? a | b : n === 2 ? a & b : a ^ b;
            if (this.quirks.resetVf) v[15] = 0;
            break;
          case 4: this.flag(x, a + b, a + b > 255); break;
          case 5: this.flag(x, a - b, a >= b); break;
          case 6: this.flag(x, src >> 1, (src & 1) === 1); break;
          case 7: this.flag(x, b - a, b >= a); break;
          case 14: this.flag(x, src << 1, src > 127); break;
          default: bad();
        }
        break;
      }
      case 9: if (n) bad(); else skip(v[x] !== v[y]); break;
      case 10: this.i = nnn; break;
      case 11: this.pc = (nnn + v[0]) & 4095; break;
      case 12:
        this.seed = (Math.imul(this.seed, 1103515245) + 12345) >>> 0;
        v[x] = (this.seed >>> 16) & nn;
        break;
      case 13: {
        // 起点绕回，超出边缘的部分裁掉；与已有的点重叠时 VF=1
        const x0 = v[x] % CW, y0 = v[y] % CH;
        let hit = 0;
        for (let r = 0; r < n && y0 + r < CH; r++) {
          const row = mem[(this.i + r) & 4095];
          for (let c = 0; c < 8 && x0 + c < CW; c++) {
            if (!((row >> (7 - c)) & 1)) continue;
            const p = (y0 + r) * CW + x0 + c;
            hit |= this.screen[p];
            this.screen[p] ^= 1;
          }
        }
        v[15] = hit;
        break;
      }
      case 14: {
        const down = ((this.keys >> (v[x] & 15)) & 1) === 1;
        if (nn === 0x9e) skip(down);
        else if (nn === 0xa1) skip(!down);
        else bad();
        break;
      }
      default:
        switch (nn) {
          case 0x07: v[x] = this.delay; break;
          case 0x0a:
            // 原版在按键松开时才继续
            if (this.waitKey >= 0 && !((this.keys >> this.waitKey) & 1)) { v[x] = this.waitKey; this.waitKey = -1; break; }
            if (this.waitKey < 0 && this.keys) this.waitKey = 31 - Math.clz32(this.keys);
            this.pc = at;
            break;
          case 0x15: this.delay = v[x]; break;
          case 0x18: this.sound = v[x]; break;
          case 0x1e: this.i = (this.i + v[x]) & 0xffff; break;
          case 0x29: this.i = 0x50 + (v[x] & 15) * 5; break;
          case 0x33:
            mem[this.i & 4095] = v[x] / 100;
            mem[(this.i + 1) & 4095] = (v[x] / 10) % 10;
            mem[(this.i + 2) & 4095] = v[x] % 10;
            break;
          case 0x55: for (let k = 0; k <= x; k++) mem[(this.i + k) & 4095] = v[k]; if (this.quirks.moveI) this.i += x + 1; break;
          case 0x65: for (let k = 0; k <= x; k++) v[k] = mem[(this.i + k) & 4095]; if (this.quirks.moveI) this.i += x + 1; break;
          default: bad();
        }
    }
  }
}

/** 迷你汇编：数字是整条指令，':名' 定义标签，'A名' 之类表示「首位 + 标签地址」，数组是原始字节 */
export function chip8Rom(items: (number | string | number[])[]): Uint8Array {
  const labels = new Map<string, number>();
  let a = 0x200;
  for (const it of items) {
    if (typeof it === 'string' && it[0] === ':') labels.set(it.slice(1), a);
    else a += Array.isArray(it) ? it.length : 2;
  }
  return Uint8Array.from(items.flatMap((it) => {
    if (Array.isArray(it)) return it;
    if (typeof it === 'string') {
      if (it[0] === ':') return [];
      const t = labels.get(it.slice(1));
      if (t === undefined) throw new Error('没有标签 ' + it);
      it = (parseInt(it[0], 16) << 12) | t;
    }
    return [it >> 8, it & 255];
  }));
}

/** 自带的两个小程序，均为本项目原创 */
export const CHIP8_DEMOS: { name: string; help: string; speed: number; rom: Uint8Array }[] = [
  {
    name: '接球', help: 'Q 向左，E 向右。接住球得分，漏掉重来。', speed: 12,
    rom: chip8Rom([
      ':start', 0x6020, 0x6108, 0x6201, 0x6301, // V0 V1 球的位置，V2 V3 速度
      0x641c, 0x651e, 0x6600, 0x6b01, 0x6c01, // V4 V5 挡板，V6 分数，VB VC 分数位置
      0x00e0, 'Aball', 0xd011, 'Apad', 0xd451, 0xf629, 0xdbc5,
      ':loop', 0x6702, 0xf715, ':tick', 0xf707, 0x3700, '1tick', // 等 2/60 秒
      'Apad', 0xd451,
      0x6804, 0xe8a1, 0x74fe, 0x6806, 0xe8a1, 0x7402, // 4 键左移，6 键右移
      0x44fe, 0x6400, 0x443a, 0x6438, // 不许出界
      0xd451,
      'Aball', 0xd011, 0x8024, 0x8134, // 擦掉球，移动
      0x4000, 0x6201, 0x403f, 0x62ff, 0x4100, 0x6301, // 碰壁反弹
      0x411d, '2hit', 0x411f, '1over',
      'Aball', 0xd011, '1loop',
      ':hit', 0x8800, 0x8845, 0x6908, 0x8895, 0x3f00, 0x00ee, // 球 X − 挡板 X 小于 8 才算接住
      0x63ff, 0xf629, 0xdbc5, 0x7601, 0xf629, 0xdbc5, 0x6a04, 0xfa18, 0x00ee,
      ':over', 0x6a14, 0xfa18, 0x673c, 0xf715, ':w', 0xf707, 0x3700, '1w', '1start',
      ':ball', [0x80], ':pad', [0xff],
    ]),
  },
  {
    name: '随机迷宫', help: '两种斜线随机铺满屏幕。不需要按键。', speed: 8,
    rom: chip8Rom([
      ':start', 0x00e0, 0x6000, 0x6100,
      ':next', 0xc201, 'Aa', 0x3200, 'Ab', 0xd014, 0x7004, 0x3040, '1next',
      0x6000, 0x7104, 0x3120, '1next',
      0x6378, 0xf315, ':w', 0xf307, 0x3300, '1w', '1start',
      ':a', [0x80, 0x40, 0x20, 0x10], ':b', [0x10, 0x20, 0x40, 0x80],
    ]),
  },
];
