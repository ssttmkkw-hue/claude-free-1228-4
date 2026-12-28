/** 把「音乐」页的曲子合成为 WAV 声音文件。用的是同一块音效芯片，听起来和主机里一样。 */
import { Synth, apuFrame, apuSnapshot, apuWrite, newApu } from './apu';
import { MEM } from './hw';

const FPS = 60;

/** 合成第 song 首曲子（从 1 数）。循环的曲子放一遍；只放一遍的，再留一秒让尾音散去 */
export function renderSong(music: Uint8Array, song: number, rate = 44100): Float32Array {
  const mem = new Uint8Array(65536), st = newApu(), synth = new Synth(rate);
  mem.set(music, MEM.MUSIC);
  for (let c = 0; c < 4; c++) mem[0xc623 + c * 8] = 2; // 与开机时的占空比一致
  apuWrite(mem, st, 0xc640, song);
  const n = Math.round(rate / FPS);
  const out: Float32Array[] = [];
  const frame = () => {
    const b = new Float32Array(n);
    synth.set(apuSnapshot(mem));
    synth.fill(b);
    out.push(b);
  };
  while (st.playing && mem[MEM.MUSIC + 1]) {
    apuFrame(mem, st);
    frame();
    if (st.playing && !st.tick && !st.step && st.order === st.first) break; // 回到开头了
  }
  if (!st.playing) for (let i = 0; i < FPS; i++) { apuFrame(mem, st); frame(); }
  const all = new Float32Array(out.length * n);
  out.forEach((b, i) => all.set(b, i * n));
  return all;
}

/** 单声道 16 位 PCM */
export function encodeWav(pcm: Float32Array, rate = 44100): Uint8Array {
  const v = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const text = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  pcm.forEach((s, i) => v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true));
  return new Uint8Array(v.buffer);
}
