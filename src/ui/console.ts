/** 主机外壳：屏幕、手柄按钮、键盘与触摸输入 */
import { app } from './app';
import { h } from './dom';

const KEYS: Record<string, number> = { ArrowUp: 1, ArrowDown: 2, ArrowLeft: 4, ArrowRight: 8, KeyZ: 16, KeyX: 32, Enter: 64, ShiftLeft: 128, ShiftRight: 128 };

export function createConsole(): { el: HTMLElement; focus(): void; screen: HTMLCanvasElement } {
  const cv = h('canvas', { width: 128, height: 128, tabindex: '0', class: 'screen', 'aria-label': '游戏屏幕，点击后可用键盘操作' });
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(128, 128);
  const status = h('span'), load = h('i'), led = h('span', { class: 'led' });
  const start = h('button', { class: 'cover', onclick: () => { app.run(); cv.focus(); } }, h('b', null, '▶'), '开机');

  // 键盘与触屏各记各的，合并后写入手柄
  let keys = 0;
  const touch = new Map<number, number>();
  const held: { code: string; ch: number }[] = [];
  const buttons = new Map<number, HTMLElement>();
  const sync = () => {
    let p = keys;
    touch.forEach((b) => (p |= b));
    app.pad = p;
    app.key = held.at(-1)?.ch ?? 0;
    buttons.forEach((el, b) => el.classList.toggle('down', (p & b) !== 0));
  };
  cv.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab' || /^F\d/.test(e.key)) return;
    e.preventDefault();
    if (e.repeat) return;
    keys |= KEYS[e.code] ?? 0;
    if (e.key.length === 1 && e.key.charCodeAt(0) < 127) held.push({ code: e.code, ch: e.key.toUpperCase().charCodeAt(0) });
    sync();
  });
  cv.addEventListener('keyup', (e) => {
    keys &= ~(KEYS[e.code] ?? 0);
    for (let i = held.length - 1; i >= 0; i--) if (held[i].code === e.code) held.splice(i, 1);
    sync();
  });
  cv.addEventListener('blur', () => { keys = 0; held.length = 0; sync(); });

  const btn = (bit: number, cls: string, text: string, label: string) => {
    const el = h('button', { class: 'pad-btn ' + cls, 'aria-label': label, tabindex: '-1' }, text);
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); touch.set(e.pointerId, bit); sync(); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) el.addEventListener(ev, (e) => { touch.delete(e.pointerId); sync(); });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    buttons.set(bit, el);
    return el;
  };

  const el = h('div', { class: 'shell' },
    h('div', { class: 'bezel' }, h('div', { class: 'glass' }, cv, start), h('div', { class: 'bezel-foot' }, led, status, h('span', { class: 'load', title: 'CPU 忙碌程度' }, load))),
    h('div', { class: 'brand' }, h('b', null, '豆腐机'), ' TOFU-8'),
    h('div', { class: 'controls' },
      h('div', { class: 'dpad' }, btn(1, 'd-up', '', '上'), btn(4, 'd-left', '', '左'), h('span', { class: 'mid' }), btn(8, 'd-right', '', '右'), btn(2, 'd-down', '', '下')),
      h('div', { class: 'pills' }, h('label', null, btn(128, 'pill', '', '选择'), '选择'), h('label', null, btn(64, 'pill', '', '开始'), '开始')),
      h('div', { class: 'ab' }, btn(32, 'b', 'B', 'B 键'), btn(16, 'a', 'A', 'A 键'))));

  const paint = () => {
    img.data.set(app.machine.screen);
    ctx.putImageData(img, 0, 0);
    const { machine: m } = app;
    const pct = Math.min(100, Math.round((m.busy / 81920) * 100));
    const s = !app.started ? '待机' : m.cpu.fault ? '出错停机' : m.cpu.halted ? '已停机' : app.running ? `${app.fps} 帧/秒　CPU ${pct}%` : `已暂停　第 ${m.frame} 帧　第 ${m.line} 行`;
    if (status.textContent !== s) status.textContent = s;
    load.style.width = (app.running ? pct : 0) + '%';
  };
  const state = () => {
    start.hidden = app.started;
    led.classList.toggle('on', app.running);
    paint();
  };
  app.on('frame', paint);
  app.on('run', state);
  app.on('cart', () => setTimeout(state));
  return { el, focus: () => cv.focus({ preventScroll: true }), screen: cv };
}
