/**
 * 音效芯片：分两半。
 * 1. apuFrame：在主机里每帧运行一次，处理衰减、滑音和音乐播放，完全确定。
 * 2. Synth：把寄存器快照变成波形，只负责发声，不影响程序运行。
 */
import { MEM } from './hw';

const CH = 0xc620;
const SONG = 0xc640;
export const CHANNELS = 4;
export const STEPS = 32;
export const PATTERNS = 8;

/** 音符编号 → 频率（赫兹） */
export const noteFreq = (n: number) => (n ? Math.round(440 * 2 ** ((n - 69) / 12)) : 0);

export interface ApuState {
  /** 每个声道距离下次衰减的帧数 */
  timer: number[];
  playing: boolean;
  /** 曲目顺序表中的位置、段内步数、步内帧数 */
  order: number;
  step: number;
  tick: number;
  /** 当前曲子在顺序表里的起点，循环时回到这里 */
  first: number;
}
export const newApu = (): ApuState => ({ timer: [0, 0, 0, 0], playing: false, order: 0, step: 0, tick: 0, first: 0 });

/** 顺序表每项的低 3 位是段落编号，高两位说明放完之后做什么；都为 0 则接着放下一项 */
export const SONG_LOOP = 0x80;
export const SONG_STOP = 0x40;
const SONG_END = SONG_LOOP | SONG_STOP;
const songLength = (mem: Uint8Array) => Math.min(64, mem[MEM.MUSIC + 1]);
/** 第 n 首曲子（从 1 数）在顺序表里的起点；没有这么多首时放第一首 */
function songStart(mem: Uint8Array, n: number) {
  for (let i = 0; i < songLength(mem); i++) {
    if (n === 1) return i;
    if (mem[MEM.MUSIC + 2 + i] & SONG_END) n--;
  }
  return 0;
}

/** 写音效寄存器时的副作用 */
export function apuWrite(mem: Uint8Array, st: ApuState, addr: number, v: number) {
  if (addr === SONG) {
    st.playing = v !== 0;
    st.step = st.tick = 0;
    st.order = st.first = songStart(mem, v);
    if (!v) for (let c = 0; c < CHANNELS; c++) mem[CH + c * 8 + 1] = 0;
    return;
  }
  if (addr < CH || addr >= CH + CHANNELS * 8) return;
  const c = (addr - CH) >> 3;
  const reg = (addr - CH) & 7;
  if (reg === 0) {
    const f = noteFreq(v);
    const b = CH + c * 8;
    mem[b + 4] = f;
    mem[b + 5] = f >> 8;
  }
  if (reg <= 2) st.timer[c] = mem[CH + c * 8 + 2];
}

/**
 * 音乐数据格式（起始于 MUSICDATA）：
 *   +0 每步帧数  +1 曲目长度  +2… 顺序表（段编号，最多 64 项；+0x80 曲子到此为止并循环，+0x40 到此停止）
 *   +0x80 起 4 个乐器，每个 4 字节：音量、衰减、占空比、滑音
 *   +0x100 起 8 段乐谱，每段 32 步 × 4 声道 × 2 字节：音符（0 空，255 停）、乐器编号
 */
export function apuFrame(mem: Uint8Array, st: ApuState) {
  if (st.playing && mem[MEM.MUSIC + 1]) {
    if (st.tick === 0) {
      const pat = mem[MEM.MUSIC + 2 + st.order] & 7;
      for (let c = 0; c < CHANNELS; c++) {
        const a = MEM.MUSIC + 0x100 + (pat * STEPS + st.step) * 8 + c * 2;
        const note = mem[a];
        const b = CH + c * 8;
        if (note === 255) mem[b + 1] = 0;
        else if (note) {
          const ins = MEM.MUSIC + 0x80 + (mem[a + 1] & 7) * 4;
          mem[b] = note;
          mem[b + 1] = mem[ins];
          mem[b + 2] = mem[ins + 1];
          mem[b + 3] = mem[ins + 2];
          mem[b + 6] = mem[ins + 3];
          apuWrite(mem, st, b, note);
        }
      }
    }
    if (++st.tick >= Math.max(1, mem[MEM.MUSIC])) {
      st.tick = 0;
      if (++st.step >= STEPS) {
        st.step = 0;
        const end = mem[MEM.MUSIC + 2 + st.order];
        if (end & SONG_STOP) {
          st.playing = false;
          mem[SONG] = 0; // 程序读 SONG 就知道放完了
          for (let c = 0; c < CHANNELS; c++) if (!mem[CH + c * 8 + 2]) mem[CH + c * 8 + 1] = 0; // 不会自己衰减的长音
        } else if (end & SONG_LOOP || ++st.order >= songLength(mem)) st.order = st.first;
      }
    }
  }
  for (let c = 0; c < CHANNELS; c++) {
    const b = CH + c * 8;
    const slide = (mem[b + 6] << 24) >> 24;
    if (slide && mem[b + 1]) {
      const f = Math.max(0, Math.min(65535, (mem[b + 4] | (mem[b + 5] << 8)) + slide));
      mem[b + 4] = f;
      mem[b + 5] = f >> 8;
    }
    if (mem[b + 2] && mem[b + 1] && --st.timer[c] <= 0) {
      mem[b + 1]--;
      st.timer[c] = mem[b + 2];
    }
  }
}

/** 每帧发给合成器的快照：[频率, 音量, 占空比] × 4 */
export function apuSnapshot(mem: Uint8Array): number[] {
  const out: number[] = [];
  for (let c = 0; c < CHANNELS; c++) {
    const b = CH + c * 8;
    out.push(mem[b + 4] | (mem[b + 5] << 8), mem[b + 1] & 15, mem[b + 3] & 3);
  }
  return out;
}

/**
 * 波形合成器。必须完全自包含（不引用外部变量），
 * 因为它的源代码会被转成字符串送进 AudioWorklet。
 */
export class Synth {
  p = [0, 0, 0, 0];
  gain = [0, 0, 0, 0];
  regs = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  lfsr = 0x7fff;
  noise = 0;
  prev = 0;
  dc = 0;
  constructor(public rate: number) {}
  set(regs: number[]) {
    this.regs = regs;
  }
  fill(out: Float32Array) {
    const duty = [0.125, 0.25, 0.5, 0.75];
    const { p, gain, regs, rate } = this;
    // PolyBLEP：抹平方波跳变，减少刺耳的混叠
    const blep = (t: number, d: number) => {
      if (t < d) { t /= d; return t + t - t * t - 1; }
      if (t > 1 - d) { t = (t - 1) / d; return t * t + t + t + 1; }
      return 0;
    };
    for (let i = 0; i < out.length; i++) {
      let mix = 0;
      for (let c = 0; c < 4; c++) {
        const f = regs[c * 3];
        const vol = f ? regs[c * 3 + 1] / 15 : 0;
        gain[c] += (vol - gain[c]) * 0.01; // 平滑音量，避免爆音
        if (gain[c] < 0.0005) continue;
        const d = Math.min(0.45, f / rate);
        p[c] += c === 3 ? (f * 8) / rate : d;
        if (c === 3) {
          while (p[3] >= 1) {
            p[3]--;
            const bit = (this.lfsr ^ (this.lfsr >> 1)) & 1;
            this.lfsr = (this.lfsr >> 1) | (bit << 14);
            this.noise = this.lfsr & 1 ? 0.7 : -0.7;
          }
          mix += this.noise * gain[c];
          continue;
        }
        if (p[c] >= 1) p[c] -= 1;
        const t = p[c];
        if (c === 2) mix += (4 * Math.abs(t - 0.5) - 1) * 1.3 * gain[c];
        else {
          const w = duty[regs[c * 3 + 2]];
          mix += ((t < w ? 1 : -1) + blep(t, d) - blep((t + 1 - w) % 1, d)) * 0.7 * gain[c];
        }
      }
      // 隔直滤波
      this.dc = mix - this.prev + 0.995 * this.dc;
      this.prev = mix;
      out[i] = this.dc * 0.22;
    }
  }
}
