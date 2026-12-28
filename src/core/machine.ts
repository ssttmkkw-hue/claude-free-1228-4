/** 整机：把 CPU、显示、音效、输入接在同一块 64KB 内存上，并负责时序。 */
import { Cpu, type Bus, type CpuState } from './cpu';
import { CYCLES_PER_LINE, DEFAULT_PALETTE, H, LINES, MEM, SAVE_SIZE, W } from './hw';
import { OPS } from './isa';
import { gpuCommand, putChar, renderLine } from './video';
import { apuFrame, apuSnapshot, apuWrite, newApu, type ApuState } from './apu';

export interface Chunk {
  addr: number;
  data: Uint8Array;
}
/** 开机时装入内存的内容 */
export interface Rom {
  chunks: Chunk[];
  tiles?: Uint8Array;
  map?: Uint8Array;
  music?: Uint8Array;
  /** 上次关机时的存档区 */
  save?: Uint8Array;
}

export interface Snapshot {
  mem: Uint8Array;
  screen: Uint8ClampedArray;
  cpu: CpuState;
  apu: ApuState;
  line: number;
  lineCycles: number;
  frame: number;
  pad: number;
  /** 开机以来执行的指令数 */
  icount: number;
}

export type StopReason = 'frame' | 'break' | 'watch' | 'brk' | 'fault';

export interface Profile {
  exec: Uint32Array;
  read: Uint32Array;
  write: Uint32Array;
  cycles: Uint32Array;
}

const IO = MEM.IO;
/** 只读寄存器：手柄、键盘、帧计数、扫描线、中断来源 */
const READONLY = new Set([0, 1, 2, 3, 4, 8, 11].map((n) => IO + n));

export class Machine implements Bus {
  mem = new Uint8Array(65536);
  screen = new Uint8ClampedArray(W * H * 4);
  cpu = new Cpu(this);
  apu = newApu();
  /** 当前扫描线；每帧从 128（消隐开始）数到 159，再从 0 到 127 */
  line = 128;
  lineCycles = 0;
  frame = 0;
  icount = 0;
  rom: Rom = { chunks: [] };
  breakpoints = new Set<number>();
  watch = new Set<number>();
  watchHit = -1;
  profile: Profile | null = null;
  /** 上一帧里 CPU 真正忙碌的周期数 */
  busy = 0;
  private busyAcc = 0;
  private prevPad = 0;
  private skipBreak = -1;

  constructor() {
    this.reset();
  }

  load(rom: Rom) {
    this.rom = rom;
    this.reset();
  }

  reset() {
    const { mem, rom } = this;
    mem.fill(0);
    mem.set(DEFAULT_PALETTE, MEM.PALETTE);
    mem[0xc605] = 5;
    for (let c = 0; c < 4; c++) mem[0xc623 + c * 8] = 2;
    if (rom.tiles) mem.set(rom.tiles.subarray(0, 8192), MEM.TILES);
    if (rom.map) mem.set(rom.map.subarray(0, 1024), MEM.MAP);
    if (rom.music) mem.set(rom.music.subarray(0, 2304), MEM.MUSIC);
    if (rom.save) mem.set(rom.save.subarray(0, SAVE_SIZE), MEM.SAVE);
    for (const c of rom.chunks) mem.set(c.data, c.addr);
    this.cpu.reset();
    this.apu = newApu();
    this.line = 128;
    this.lineCycles = this.frame = this.icount = this.prevPad = this.busy = this.busyAcc = 0;
    this.skipBreak = this.watchHit = -1;
    mem[0xc608] = 128;
    for (let i = 3; i < this.screen.length; i += 4) this.screen[i] = 255;
    for (let y = 0; y < H; y++) renderLine(mem, y, this.screen);
  }

  // —— 总线 ——
  read(a: number) {
    if (this.profile) this.profile.read[a]++;
    return this.mem[a];
  }
  write(a: number, v: number) {
    v &= 255;
    if (this.profile) this.profile.write[a]++;
    if (this.watch.size && this.watch.has(a)) this.watchHit = a;
    if (a < IO || a >= IO + 256) {
      this.mem[a] = v;
      return;
    }
    if (READONLY.has(a)) return;
    this.mem[a] = v;
    if (a === 0xc615) this.cpu.stall += gpuCommand(this.mem, v);
    else if (a === 0xc617) this.cpu.stall += putChar(this.mem, v);
    else if (a >= 0xc620) apuWrite(this.mem, this.apu, a, v);
  }

  /** 设置输入。应在每帧开始前调用，保证可复现。 */
  setInput(pad: number, key: number) {
    this.mem[IO] = pad;
    this.mem[IO + 1] = pad & ~this.prevPad;
    this.mem[IO + 2] = key;
    this.prevPad = pad;
  }

  /** 时间前进若干周期；返回是否刚好跨过帧边界 */
  private advance(cycles: number): boolean {
    this.lineCycles += cycles;
    let done = false;
    while (this.lineCycles >= CYCLES_PER_LINE) {
      this.lineCycles -= CYCLES_PER_LINE;
      if (this.line < H) renderLine(this.mem, this.line, this.screen);
      this.line = (this.line + 1) % LINES;
      this.mem[0xc608] = this.line;
      if (this.line === 128) {
        done = true;
        this.endFrame();
        this.irq(2);
      }
      if (this.line === this.mem[0xc609]) this.irq(1);
    }
    return done;
  }

  private endFrame() {
    apuFrame(this.mem, this.apu);
    this.frame++;
    this.mem[0xc603] = this.frame;
    this.mem[0xc604] = this.frame >> 8;
    this.busy = this.busyAcc;
    this.busyAcc = 0;
    this.cpu.waiting = false; // WAIT 到此结束
  }

  private irq(src: number) {
    const { mem, cpu } = this;
    if (!(mem[0xc60a] & src) || !cpu.i || cpu.halted) return;
    mem[0xc60b] = src;
    this.lineCycles += cpu.interrupt(mem[0xc60c] | (mem[0xc60d] << 8));
  }

  private exec(): number {
    const { cpu } = this;
    const pc = cpu.pc;
    const n = cpu.step();
    if (this.profile) {
      // 整条指令的字节都算「执行」，这样热力图不会把取指误当作读数据
      for (let k = OPS[this.mem[pc]]?.size ?? 1; k--; ) this.profile.exec[(pc + k) & 0xffff]++;
      this.profile.cycles[pc] += n;
    }
    this.busyAcc += n;
    this.icount++;
    return n;
  }

  /** 执行一条指令（CPU 在休息时则快进到它醒来或本帧结束） */
  stepInstruction(): { frameDone: boolean } {
    const { cpu } = this;
    cpu.brk = false;
    this.watchHit = -1;
    this.skipBreak = -1;
    if (cpu.waiting || cpu.halted) {
      while (cpu.waiting || cpu.halted) if (this.advance(CYCLES_PER_LINE - this.lineCycles)) return { frameDone: true };
      return { frameDone: false };
    }
    return { frameDone: this.advance(this.exec()) };
  }

  /** 从断点处继续运行时调用：允许越过当前位置的断点一次 */
  resume() {
    this.skipBreak = this.cpu.pc;
  }

  /** 一直运行到本帧结束，或因断点等原因提前停下 */
  runFrame(): StopReason {
    const { cpu } = this;
    this.watchHit = -1;
    for (;;) {
      if (cpu.halted || cpu.waiting) {
        if (this.advance(CYCLES_PER_LINE - this.lineCycles)) return 'frame';
        continue;
      }
      if (this.breakpoints.size && this.breakpoints.has(cpu.pc) && this.skipBreak !== cpu.pc) return 'break';
      this.skipBreak = -1;
      const done = this.advance(this.exec());
      if (cpu.fault) return 'fault';
      if (cpu.brk) {
        cpu.brk = false;
        return 'brk';
      }
      if (this.watchHit >= 0) return 'watch';
      if (done) return 'frame';
    }
  }

  /** 存档区的当前内容 */
  saveRam() {
    return this.mem.slice(MEM.SAVE, MEM.SAVE + SAVE_SIZE);
  }

  sound() {
    return apuSnapshot(this.mem);
  }

  startProfile() {
    const mk = () => new Uint32Array(65536);
    this.profile = { exec: mk(), read: mk(), write: mk(), cycles: mk() };
  }

  save(): Snapshot {
    return {
      mem: this.mem.slice(), screen: this.screen.slice(), cpu: this.cpu.save(),
      apu: { ...this.apu, timer: [...this.apu.timer] },
      line: this.line, lineCycles: this.lineCycles, frame: this.frame, pad: this.prevPad, icount: this.icount,
    };
  }
  restore(s: Snapshot) {
    this.mem.set(s.mem);
    this.screen.set(s.screen);
    this.cpu.load(s.cpu);
    this.apu = { ...s.apu, timer: [...s.apu.timer] };
    this.line = s.line;
    this.lineCycles = s.lineCycles;
    this.frame = s.frame;
    this.prevPad = s.pad;
    this.icount = s.icount;
    this.skipBreak = this.watchHit = -1;
  }

  /** 画面与内存的指纹，用于验证可复现性 */
  hash(): string {
    let h = 0x811c9dc5;
    const mix = (b: number) => { h = Math.imul(h ^ b, 0x01000193); };
    this.mem.forEach(mix);
    this.screen.forEach(mix);
    this.cpu.r.forEach(mix);
    return (h >>> 0).toString(16);
  }
}
