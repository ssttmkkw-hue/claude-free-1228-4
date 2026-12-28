/** 图块地图编辑器：32×32 格，实时写入运行中的机器 */
import { PALETTE_HEX } from '../core/hw';
import { app } from './app';
import { h, toast } from './dom';
import { drawSheet } from './sprites';

const SIZE = 512;

export function createMap(): HTMLElement {
  let tile = 3;
  let tool: 'pen' | 'rect' | 'fill' = 'pen';
  let undo: Uint8Array[] = [];
  let hover: [number, number] | null = null;
  let drag: { x: number; y: number; v: number } | null = null;
  const cv = h('canvas', { width: SIZE, height: SIZE, class: 'map-canvas', 'aria-label': '地图编辑区' });
  const ctx = cv.getContext('2d')!;
  const sheet = h('canvas', { width: 128, height: 128, class: 'sheet', 'aria-label': '选择图案' });
  const mark = h('div', { class: 'sheet-mark' });
  const info = h('p', { class: 'heat-info' });
  const small = h('canvas', { width: 256, height: 256 });
  const sctx = small.getContext('2d')!;
  const rgb = PALETTE_HEX.map((c) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)));

  const draw = () => {
    const img = sctx.createImageData(256, 256);
    const { map, tiles } = app.cart;
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      const t = map[(y >> 3) * 32 + (x >> 3)];
      const b = tiles[t * 32 + (y & 7) * 4 + ((x & 7) >> 1)];
      const v = x & 1 ? b & 15 : b >> 4;
      const o = (y * 256 + x) * 4;
      const c = v ? rgb[v] : ((x >> 3) + (y >> 3)) & 1 ? [58, 50, 54] : [51, 43, 47];
      img.data.set([c[0], c[1], c[2], 255], o);
    }
    sctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, SIZE, SIZE);
    // 屏幕能看到的范围
    const m = app.machine.mem;
    const sx = app.started ? m[0xc606] : 0, sy = app.started ? m[0xc607] : 0;
    ctx.strokeStyle = 'rgba(247,197,49,.9)';
    ctx.lineWidth = 2;
    for (const dx of [0, -256]) for (const dy of [0, -256]) ctx.strokeRect((sx + dx) * 2 + 1, (sy + dy) * 2 + 1, 254, 254);
    if (hover) {
      const x0 = Math.min(hover[0], drag && tool === 'rect' ? drag.x : hover[0]), y0 = Math.min(hover[1], drag && tool === 'rect' ? drag.y : hover[1]);
      const x1 = Math.max(hover[0], drag && tool === 'rect' ? drag.x : hover[0]), y1 = Math.max(hover[1], drag && tool === 'rect' ? drag.y : hover[1]);
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(x0 * 16 + 1, y0 * 16 + 1, (x1 - x0 + 1) * 16 - 2, (y1 - y0 + 1) * 16 - 2);
    }
    drawSheet(sheet);
    mark.style.cssText = `left:${(tile & 15) * 6.25}%;top:${(tile >> 4) * 6.25}%;width:6.25%;height:6.25%`;
    info.textContent = `画笔：图案 ${tile}` + (hover ? `　列 ${hover[0]} 行 ${hover[1]}，图案 ${app.cart.map[hover[1] * 32 + hover[0]]}` : '');
  };
  const put = (x: number, y: number, v: number) => app.poke('map', y * 32 + x, v);
  const at = (e: PointerEvent): [number, number] => {
    const r = cv.getBoundingClientRect();
    const f = (v: number) => Math.max(0, Math.min(31, Math.floor(v * 32)));
    return [f((e.clientX - r.left) / r.width), f((e.clientY - r.top) / r.height)];
  };
  const snap = () => { undo.push(app.cart.map.slice()); if (undo.length > 60) undo.shift(); };
  const flood = (x: number, y: number, v: number) => {
    const from = app.cart.map[y * 32 + x];
    if (from === v) return;
    const q = [[x, y]];
    while (q.length) {
      const [a, b] = q.pop()!;
      if (a < 0 || b < 0 || a > 31 || b > 31 || app.cart.map[b * 32 + a] !== from) continue;
      put(a, b, v);
      q.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]);
    }
  };
  const done = () => { draw(); app.redraw(); };

  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    const [x, y] = at(e);
    if (e.altKey) { tile = app.cart.map[y * 32 + x]; return draw(); }
    snap();
    drag = { x, y, v: e.button === 2 ? 0 : tile };
    if (tool === 'fill') { flood(x, y, drag.v); drag = null; }
    else if (tool === 'pen') put(x, y, drag.v);
    done();
  });
  cv.addEventListener('pointermove', (e) => {
    const [x, y] = at(e);
    if (hover && hover[0] === x && hover[1] === y) return;
    if (drag && tool === 'pen' && hover) {
      const n = Math.max(Math.abs(x - hover[0]), Math.abs(y - hover[1]));
      for (let i = 1; i <= n; i++) put(Math.round(hover[0] + ((x - hover[0]) * i) / n), Math.round(hover[1] + ((y - hover[1]) * i) / n), drag.v);
      app.redraw();
    }
    hover = [x, y];
    draw();
  });
  cv.addEventListener('pointerup', (e) => {
    if (drag && tool === 'rect') {
      const [x, y] = at(e);
      for (let b = Math.min(y, drag.y); b <= Math.max(y, drag.y); b++) for (let a = Math.min(x, drag.x); a <= Math.max(x, drag.x); a++) put(a, b, drag.v);
    }
    drag = null;
    done();
  });
  cv.addEventListener('pointerleave', () => { if (!drag) { hover = null; draw(); } });
  sheet.addEventListener('pointerdown', (e) => {
    const r = sheet.getBoundingClientRect();
    tile = Math.floor(((e.clientX - r.left) / r.width) * 16) + Math.floor(((e.clientY - r.top) / r.height) * 16) * 16;
    draw();
  });

  const doUndo = () => {
    const u = undo.pop();
    if (!u) return toast('没有可以撤销的操作');
    u.forEach((v, i) => app.poke('map', i, v));
    done();
  };
  const tools = ([['pen', '画笔'], ['rect', '矩形'], ['fill', '填充']] as const).map(([k, n]) => ({ k, el: h('button', { onclick: () => set(k) }, n) }));
  const set = (k: typeof tool) => { tool = k; tools.forEach((t) => t.el.classList.toggle('on', t.k === k)); };
  set('pen');

  const el = h('section', { class: 'pane map', tabindex: '-1' },
    h('div', { class: 'map-main' },
      h('div', { class: 'row' }, h('span', { class: 'seg' }, tools.map((t) => t.el)), h('button', { onclick: doUndo }, '撤销'),
        h('button', { onclick: () => { snap(); app.cart.map.forEach((_, i) => app.poke('map', i, 0)); done(); } }, '清空')),
      cv, info),
    h('div', { class: 'map-side' }, h('div', { class: 'sheet-wrap' }, sheet, mark),
      h('p', { class: 'hint' }, '左键铺图案，右键擦除，Alt 点击吸取。黄框是屏幕当前看到的范围。'),
      h('p', { class: 'hint' }, '程序里要打开图块层才能看到：汇编把 7 写入 VIDEO，豆语用 图层(7)。')));
  el.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); doUndo(); } });
  app.on('cart', () => { undo = []; draw(); });
  app.on('show', () => { if (el.offsetParent) draw(); });
  let n = 0;
  app.on('frame', () => { if (el.offsetParent && app.running && ++n % 6 === 0) draw(); });
  return el;
}
