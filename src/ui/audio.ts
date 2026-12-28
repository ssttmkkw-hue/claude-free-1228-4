/** 声音输出：优先 AudioWorklet，不可用时退回 ScriptProcessor。 */
import { Synth } from '../core/apu';

export class Speaker {
  private ctx: AudioContext | null = null;
  private send: ((r: number[]) => void) | null = null;
  private gain: GainNode | null = null;

  constructor(public muted = false) {}

  /** 必须由用户操作触发 */
  async start() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    if (typeof AudioContext === 'undefined') return;
    const ctx = (this.ctx = new AudioContext());
    const gain = (this.gain = ctx.createGain());
    gain.gain.value = this.muted ? 0 : 1;
    gain.connect(ctx.destination);
    try {
      // 把合成器的源代码直接送进声音线程，避免额外的文件请求（file:// 下也能用）
      const code = `const Synth = ${Synth.toString()};
registerProcessor('tofu', class extends AudioWorkletProcessor {
  constructor() { super(); this.s = new Synth(sampleRate); this.port.onmessage = (e) => this.s.set(e.data); }
  process(_, [out]) { this.s.fill(out[0]); for (let i = 1; i < out.length; i++) out[i].set(out[0]); return true; }
});`;
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url);
      const node = new AudioWorkletNode(ctx, 'tofu', { numberOfInputs: 0 });
      node.connect(gain);
      this.send = (r) => node.port.postMessage(r);
    } catch {
      const synth = new Synth(ctx.sampleRate);
      const node = ctx.createScriptProcessor(1024, 0, 1);
      node.onaudioprocess = (e) => synth.fill(e.outputBuffer.getChannelData(0));
      node.connect(gain);
      this.send = (r) => synth.set(r);
    }
  }
  play(regs: number[]) {
    this.send?.(regs);
  }
  silence() {
    this.send?.(new Array(12).fill(0));
  }
  setMuted(m: boolean) {
    this.muted = m;
    if (this.gain) this.gain.gain.value = m ? 0 : 1;
  }
  get kind() {
    return this.ctx ? this.ctx.state : 'none';
  }
}
