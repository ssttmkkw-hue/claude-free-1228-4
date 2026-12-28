/**
 * 时间倒流。
 * 主机是完全确定的，所以不必保存每一帧：只要每隔一段存一份快照，
 * 再记下每帧的按键，就能重演出其间任意时刻，精确到一条指令。
 */
import type { Machine, Snapshot } from './machine';

export class History {
  private keys: Snapshot[] = [];
  private inputs = new Map<number, [number, number]>();
  private force = true;
  /** 已记录到的最后一帧（可以重演到它的结束） */
  end = 0;

  constructor(public every = 15, public limit = 60 * 120) {}

  clear() {
    this.keys = [];
    this.inputs.clear();
    this.force = true;
    this.end = 0;
  }
  /** 外界改动了内存（如编辑精灵）时调用，下一帧会重新存快照 */
  mark() {
    this.force = true;
  }
  /** 能回到的最早一帧 */
  get start() {
    return this.keys[0]?.frame ?? 0;
  }

  /** 每帧开始、写入按键之前调用 */
  record(m: Machine, pad: number, key: number) {
    const f = m.frame;
    if (f < this.end) {
      // 从过去重新出发：原来的未来作废
      while (this.keys.length && this.keys[this.keys.length - 1].frame >= f) this.keys.pop();
      for (let i = f; i <= this.end; i++) this.inputs.delete(i);
      this.force = true;
    }
    this.inputs.set(f, [pad, key]);
    this.end = f + 1;
    const last = this.keys[this.keys.length - 1];
    if (this.force || !last || f - last.frame >= this.every) {
      if (last?.frame === f) this.keys.pop();
      this.keys.push(m.save());
      this.force = false;
    }
    while (this.keys.length > 1 && f - this.keys[1].frame >= this.limit) {
      const old = this.keys.shift()!;
      for (let i = old.frame; i < this.keys[0].frame; i++) this.inputs.delete(i);
    }
  }

  private replay(m: Machine, from: Snapshot, done: () => boolean, whole: boolean) {
    const { breakpoints, watch, profile } = m;
    m.breakpoints = new Set();
    m.watch = new Set();
    m.profile = null;
    m.restore(from);
    let fed = -1;
    try {
      while (!done()) {
        if (fed !== m.frame) {
          const i = this.inputs.get(m.frame);
          if (!i) break;
          fed = m.frame;
          m.setInput(i[0], i[1]);
        }
        if (whole) m.runFrame();
        else m.stepInstruction();
      }
    } finally {
      Object.assign(m, { breakpoints, watch, profile });
    }
    return fed;
  }

  /** 回到第 frame 帧开始的时刻。返回最近一次写入按键的帧号，失败返回 null */
  seek(m: Machine, frame: number): number | null {
    const k = this.keys.findLast((s) => s.frame <= frame);
    if (!k) return null;
    return this.replay(m, k, () => m.frame >= frame, true);
  }

  /**
   * 依次重演 from 到 to 帧，每到一帧就调用 each（此时画面是上一帧画完的样子）。
   * 应传入另一台机器，正在运行的那台不受影响。
   */
  play(m: Machine, from: number, to: number, each: (frame: number) => void) {
    if (this.seek(m, from) === null) return;
    each(from);
    for (let f = from + 1; f <= to; f++) {
      // 中途存过快照就从快照接着走：外界的修改（如编辑精灵）只记录在快照里
      const k = this.keys.findLast((s) => s.frame === f - 1);
      if (k) m.restore(k);
      const i = this.inputs.get(f - 1);
      if (!i) return;
      m.setInput(i[0], i[1]);
      while (m.frame < f) m.runFrame();
      each(f);
    }
  }

  /** 倒退一条指令 */
  stepBack(m: Machine): number | null {
    const target = m.icount - 1;
    const k = this.keys.findLast((s) => s.icount <= target);
    if (!k) return null;
    return this.replay(m, k, () => m.icount >= target, false);
  }
}
