/** 用文字写曲子，供示例使用。每个声道一行，空格分隔 32 步：音名+八度、. 表示空、x 表示停 */
import { defaultMusic } from '../core/cart';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = (n: number) => (n === 255 ? '停' : n ? NAMES[n % 12].padEnd(2, '-') + (Math.floor(n / 12) - 1) : '···');
export const parseNote = (s: string) => {
  if (s === '.') return 0;
  if (s === 'x') return 255;
  const m = /^([A-G]#?)(\d)$/.exec(s);
  if (!m) throw new Error('看不懂的音符 ' + s);
  return NAMES.indexOf(m[1]) + (+m[2] + 1) * 12;
};

/** patterns[段][声道] = [乐器, 文字] */
export function makeSong(tempo: number, order: number[], patterns: [number, string][][], instruments?: number[]): Uint8Array {
  const m = defaultMusic();
  m[0] = tempo;
  m[1] = order.length;
  m.set(order, 2);
  if (instruments) m.set(instruments, 0x80);
  patterns.forEach((chs, p) => chs.forEach(([ins, text], c) => {
    text.trim().split(/[\s|]+/).forEach((s, i) => {
      const a = 0x100 + (p * 32 + i) * 8 + c * 2;
      m[a] = parseNote(s);
      m[a + 1] = m[a] ? ins : 0;
    });
  }));
  return m;
}
