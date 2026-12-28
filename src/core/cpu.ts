/** TOFU-8 的 CPU。只依赖指令表，通过 Bus 访问外界，可单独拿去使用。 */
import { OPS } from './isa';

export interface Bus {
  read(addr: number): number;
  write(addr: number, value: number): void;
}

export interface CpuState {
  r: number[];
  pc: number;
  sp: number;
  z: boolean;
  n: boolean;
  c: boolean;
  i: boolean;
  waiting: boolean;
  halted: boolean;
  fault: string;
  seed: number;
}

export const SEED = 0x70f08; // 「TOFU8」的谐音种子
export const hex = (n: number, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');

export class Cpu {
  /** 8 个 8 位寄存器。P0 = R1:R0，P1 = R3:R2……（编号小的是低字节） */
  r = new Uint8Array(8);
  pc = 0;
  sp = 0;
  z = false;
  n = false;
  c = false;
  /** 中断允许 */
  i = false;
  waiting = false;
  halted = false;
  /** 非空表示出错停机 */
  fault = '';
  seed = SEED;
  /** 执行了 BRK */
  brk = false;
  /** 外设（绘图芯片）借用的额外周期 */
  stall = 0;

  constructor(private bus: Bus) {}

  reset() {
    this.r.fill(0);
    this.pc = 0;
    this.sp = 0; // 先减后写，所以第一个压栈字节落在 0xFFFF
    this.z = this.n = this.c = this.i = false;
    this.waiting = this.halted = this.brk = false;
    this.fault = '';
    this.seed = SEED;
    this.stall = 0;
  }

  save(): CpuState {
    const { pc, sp, z, n, c, i, waiting, halted, fault, seed } = this;
    return { r: [...this.r], pc, sp, z, n, c, i, waiting, halted, fault, seed };
  }
  load(s: CpuState) {
    const { r, ...rest } = s;
    Object.assign(this, rest);
    this.r.set(r);
    this.brk = false;
    this.stall = 0;
  }

  pair(i: number) {
    return this.r[i * 2] | (this.r[i * 2 + 1] << 8);
  }
  setPair(i: number, v: number) {
    this.r[i * 2] = v;
    this.r[i * 2 + 1] = v >> 8;
  }

  push(v: number) {
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, v & 255);
  }
  pop() {
    const v = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return v;
  }
  private push16(v: number) {
    this.push(v >> 8);
    this.push(v);
  }
  private pop16() {
    const lo = this.pop();
    return lo | (this.pop() << 8);
  }

  get flagsByte() {
    return (this.z ? 1 : 0) | (this.c ? 2 : 0) | (this.n ? 4 : 0) | (this.i ? 8 : 0) | (this.waiting ? 16 : 0);
  }

  /** 响应中断：保存 PC 和标志，跳到处理程序。返回消耗的周期。 */
  interrupt(vector: number) {
    this.push16(this.pc);
    this.push(this.flagsByte); // 含「正在 WAIT」标志：中断返回后继续休息
    this.waiting = false;
    this.i = false;
    this.pc = vector;
    return 6;
  }

  private zn(v: number) {
    this.z = (v & 255) === 0;
    this.n = (v & 128) !== 0;
  }
  private zn16(v: number) {
    this.z = (v & 0xffff) === 0;
    this.n = (v & 0x8000) !== 0;
  }
  private rand() {
    let x = this.seed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seed = x >>> 0;
    return (this.seed >>> 8) & 255;
  }

  /** 两操作数的 8 位运算。k 对应 0x30 段的顺序。 */
  private alu(k: number, d: number, b: number) {
    const r = this.r;
    const a = r[d];
    let v: number;
    switch (k) {
      case 0: case 1: // ADD ADC
        v = a + b + (k && this.c ? 1 : 0);
        this.c = v > 255;
        r[d] = v;
        break;
      case 2: case 3: // SUB SBC
        v = a - b - (k === 3 && this.c ? 1 : 0);
        this.c = v < 0;
        r[d] = v;
        break;
      case 4: // CMP
        v = a - b;
        this.c = v < 0;
        break;
      case 5: r[d] = v = a & b; break;
      case 6: r[d] = v = a | b; break;
      case 7: r[d] = v = a ^ b; break;
      default: v = a & b; // TST
    }
    this.zn(v);
  }

  private shift(k: number, d: number, n: number) {
    let v = this.r[d];
    // 移动超过 8 位和移动 8 位结果一致（循环移位则取余），避免无意义的长循环
    n = k < 3 ? Math.min(n, 9) : n > 8 ? ((n - 1) & 7) + 1 : n;
    for (; n > 0; n--) {
      switch (k) {
        case 0: this.c = v > 127; v = (v << 1) & 255; break;
        case 1: this.c = (v & 1) === 1; v >>= 1; break;
        case 2: this.c = (v & 1) === 1; v = (v >> 1) | (v & 128); break;
        case 3: this.c = v > 127; v = ((v << 1) | (v >> 7)) & 255; break;
        default: this.c = (v & 1) === 1; v = (v >> 1) | ((v & 1) << 7);
      }
    }
    this.r[d] = v;
    this.zn(v);
  }

  /** 执行一条指令，返回消耗的周期数 */
  step(): number {
    const { bus, r } = this;
    const start = this.pc;
    const op = bus.read(start);
    const d = OPS[op];
    if (!d) {
      this.halted = true;
      this.fault = `地址 0x${hex(start, 4)} 处的 0x${hex(op)} 不是有效指令，程序可能跑进了数据区（是否忘了 HLT、RET 或 JMP？）`;
      return 1;
    }
    // 取操作数：按编码规则统一解码
    const at = (k: number) => bus.read((start + k) & 0xffff);
    this.pc = (start + d.size) & 0xffff;
    const rb = d.size > 1 ? at(1) : 0;
    const x = (rb >> 4) & 7; // 第一个寄存器
    const y = rb & 7; // 第二个寄存器
    const px = x & 3;
    const py = y & 3;
    const im8 = () => at(2);
    const im16 = () => at(2) | (at(3) << 8);
    const a16 = () => at(1) | (at(2) << 8); // 无寄存器字节的指令
    let v: number;

    if (op >= 0x30 && op <= 0x41) {
      this.alu((op - 0x30) >> 1, x, op & 1 ? im8() : r[y]);
    } else if (op >= 0x70 && op <= 0x79) {
      this.shift((op - 0x70) >> 1, x, op & 1 ? r[y] : im8());
    } else
      switch (op) {
        case 0x00: this.halted = true; this.pc = start; break;
        case 0x01: break;
        case 0x02: this.waiting = true; break;
        case 0x03: this.brk = true; break;
        case 0x04: this.i = true; break;
        case 0x05: this.i = false; break;
        case 0x06:
          v = this.pop();
          this.z = !!(v & 1); this.c = !!(v & 2); this.n = !!(v & 4); this.i = !!(v & 8); this.waiting = !!(v & 16);
          this.pc = this.pop16();
          break;
        case 0x07: r[x] = this.rand(); break;

        case 0x10: r[x] = r[y]; break;
        case 0x11: r[x] = im8(); break;
        case 0x12: this.setPair(px, im16()); break;
        case 0x13: this.setPair(px, this.pair(py)); break;
        case 0x14: v = r[x]; r[x] = r[y]; r[y] = v; break;
        case 0x15: this.push(r[x]); break;
        case 0x16: this.push16(this.pair(px)); break;
        case 0x17: r[x] = this.pop(); break;
        case 0x18: this.setPair(px, this.pop16()); break;

        case 0x20: r[x] = bus.read(im16()); break;
        case 0x21: r[x] = bus.read(this.pair(py)); break;
        case 0x22: r[x] = bus.read((this.pair(py) + im8()) & 0xffff); break;
        case 0x23: v = this.pair(py); this.setPair(py, v + 1); r[x] = bus.read(v); break;
        case 0x24: r[x] = bus.read((im16() + r[y]) & 0xffff); break;
        case 0x25: v = im16(); this.setPair(px, bus.read(v) | (bus.read((v + 1) & 0xffff) << 8)); break;
        case 0x26: v = this.pair(py); this.setPair(px, bus.read(v) | (bus.read((v + 1) & 0xffff) << 8)); break;

        case 0x28: bus.write(im16(), r[x]); break;
        case 0x29: bus.write(this.pair(px), r[y]); break;
        case 0x2a: bus.write((this.pair(px) + im8()) & 0xffff, r[y]); break;
        case 0x2b: v = this.pair(px); bus.write(v, r[y]); this.setPair(px, v + 1); break;
        case 0x2c: bus.write((im16() + r[x]) & 0xffff, r[y]); break;
        case 0x2d: v = im16(); bus.write(v, r[px * 2]); bus.write((v + 1) & 0xffff, r[px * 2 + 1]); break;
        case 0x2e: v = this.pair(px); bus.write(v, r[py * 2]); bus.write((v + 1) & 0xffff, r[py * 2 + 1]); break;

        case 0x50: case 0x51: case 0x52:
          v = this.pair(px) + (op === 0x50 ? im16() : op === 0x51 ? this.pair(py) : r[y]);
          this.c = v > 0xffff;
          this.setPair(px, v);
          this.zn16(v);
          break;
        case 0x53: case 0x54: case 0x55: case 0x56:
          v = this.pair(px) - (op & 1 ? im16() : this.pair(py));
          this.c = v < 0;
          if (op < 0x55) this.setPair(px, v);
          this.zn16(v);
          break;

        case 0x60: this.zn(++r[x]); break;
        case 0x61: v = this.pair(px) + 1; this.setPair(px, v); this.zn16(v); break;
        case 0x62: this.zn(--r[x]); break;
        case 0x63: v = this.pair(px) - 1; this.setPair(px, v); this.zn16(v); break;
        case 0x64: r[x] = -r[x]; this.zn(r[x]); break;
        case 0x65: r[x] = ~r[x]; this.zn(r[x]); break;
        case 0x66: v = r[x] * r[y]; r[x] = v; this.c = v > 255; this.zn(v); break;
        case 0x67: v = (r[x] * r[y]) >> 8; r[x] = v; this.zn(v); break;
        case 0x68: this.c = r[y] === 0; r[x] = this.c ? 255 : r[x] / r[y]; this.zn(r[x]); break;
        case 0x69: this.c = r[y] === 0; if (!this.c) r[x] %= r[y]; this.zn(r[x]); break;

        case 0x80: this.pc = a16(); break;
        case 0x81: this.pc = this.pair(px); break;
        case 0x82: if (this.z) this.pc = a16(); break;
        case 0x83: if (!this.z) this.pc = a16(); break;
        case 0x84: if (this.c) this.pc = a16(); break;
        case 0x85: if (!this.c) this.pc = a16(); break;
        case 0x86: if (this.n) this.pc = a16(); break;
        case 0x87: if (!this.n) this.pc = a16(); break;
        case 0x88: if (--r[x] !== 0) this.pc = im16(); break;
        case 0x89: v = a16(); this.push16(this.pc); this.pc = v; break;
        case 0x8a: this.push16(this.pc); this.pc = this.pair(px); break;
        case 0x8b: this.pc = this.pop16(); break;
      }
    const extra = this.stall;
    this.stall = 0;
    return d.cycles + extra;
  }
}
