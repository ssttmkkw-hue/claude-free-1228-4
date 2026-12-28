/** 图案、地图、音乐编辑器共用的撤销与重做 */
import { app } from './app';
import { h, toast } from './dom';

const LIMIT = 80;
const same = (a: Uint8Array, b: Uint8Array) => a.every((v, i) => v === b[i]);

/** write 负责写入一个字节；after 在整体恢复后调用，用来重画 */
export function createUndo(area: 'tiles' | 'map' | 'music', write: (offset: number, v: number) => void, after: () => void) {
  const back: Uint8Array[] = [];
  const ahead: Uint8Array[] = [];
  /** 上次撤销或重做之后的样子；与现在不同说明又改过，「重做」就作废 */
  let mark: Uint8Array | null = null;
  const now = () => app.cart[area];
  const move = (from: Uint8Array[], to: Uint8Array[], none: string) => {
    if (!mark || !same(mark, now())) ahead.length = 0;
    // 跳过「点了一下但什么也没变」留下的记录
    while (from.length && same(from[from.length - 1], now())) from.pop();
    const s = from.pop();
    if (!s) return toast(none);
    to.push(now().slice());
    s.forEach((v, i) => write(i, v));
    mark = s;
    after();
  };
  const undo = () => move(back, ahead, '没有可以撤销的操作');
  const redo = () => move(ahead, back, '没有可以重做的操作');
  return {
    /** 每次修改之前调用 */
    snap() {
      back.push(now().slice());
      if (back.length > LIMIT) back.shift();
    },
    clear() { back.length = ahead.length = 0; mark = null; },
    /** 处理快捷键；认得的返回 true */
    key(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
      const k = e.key.toLowerCase();
      if (k !== 'z' && k !== 'y') return false;
      e.preventDefault();
      if (k === 'y' || e.shiftKey) redo(); else undo();
      return true;
    },
    buttons: () => [h('button', { title: 'Ctrl+Z', onclick: undo }, '撤销'), h('button', { title: 'Ctrl+Shift+Z 或 Ctrl+Y', onclick: redo }, '重做')],
  };
}
