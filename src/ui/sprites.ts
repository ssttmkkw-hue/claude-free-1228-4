/** 图案编辑器：直接修改卡带图案，并实时写入运行中的机器 */
import { MEM, PALETTE_HEX, PALETTE_NAMES } from '../core/hw';
import { hex } from '../core/cpu';
import { app } from './app';
import { h, toast } from './dom';
import { fitImage, placeImage, sheetPixels } from '../core/image';
import { fileName, saveCanvas } from './share';
import { createUndo } from './undo';

const css = PALETTE_HEX.map((c) => '#' + c);
const rgba = PALETTE_HEX.map((c) => parseInt(c.slice(4) + c.slice(2, 4) + c.slice(0, 2), 16) | 0xff000000);
const BIG = 320;

export const tileOffset = (n: number, x: number, y: number) => ((n + (x >> 3) + (y >> 3) * 16) & 255) * 32 + (y & 7) * 4 + ((x & 7) >> 1);

/** 把卡带的整张图案表画到 128×128 画布 */
export function drawSheet(cv: HTMLCanvasElement) {
  const c = cv.getContext('2d')!;
  const img = c.createImageData(128, 128);
  const px = new Uint32Array(img.data.buffer);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const b = app.cart.tiles[(((y >> 3) * 16 + (x >> 3)) * 32) + (y & 7) * 4 + ((x & 7) >> 1)];
    const v = x & 1 ? b & 15 : b >> 4;
    px[y * 128 + x] = v ? rgba[v] : ((x >> 2) + (y >> 2)) & 1 ? 0xff3a3236 : 0xff332b2f;
  }
  c.putImageData(img, 0, 0);
}

export function createSprites(): HTMLElement {
  let cur = 1, color = 1, size = 8;
  let tool: 'pen' | 'fill' | 'pick' = 'pen';
  let clip: number[] | null = null;
  const big = h('canvas', { width: BIG, height: BIG, class: 'big-tile', 'aria-label': '图案放大编辑区' });
  const sheet = h('canvas', { width: 128, height: 128, class: 'sheet', 'aria-label': '图案表，点击选择' });
  const mark = h('div', { class: 'sheet-mark' });
  const label = h('span', { class: 'tile-label' });
  const note = h('p', { class: 'hint warn' });

  const get = (x: number, y: number) => {
    const b = app.cart.tiles[tileOffset(cur, x, y)];
    return x & 1 ? b & 15 : b >> 4;
  };
  const put = (x: number, y: number, c: number) => {
    const o = tileOffset(cur, x, y);
    const b = app.cart.tiles[o];
    app.poke('tiles', o, x & 1 ? (b & 0xf0) | c : (b & 15) | (c << 4));
  };
  const grab = () => Array.from({ length: size * size }, (_, i) => get(i % size, (i / size) | 0));
  const paste = (a: number[]) => a.forEach((c, i) => put(i % size, (i / size) | 0, c));

  const draw = () => {
    const c = big.getContext('2d')!;
    const s = BIG / size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const v = get(x, y);
      c.fillStyle = v ? css[v] : (x + y) & 1 ? '#3a3236' : '#332b2f';
      c.fillRect(x * s, y * s, s, s);
    }
    c.fillStyle = 'rgba(255,255,255,.09)';
    for (let i = 1; i < size; i++) {
      c.fillRect(i * s, 0, 1, BIG);
      c.fillRect(0, i * s, BIG, 1);
    }
    drawSheet(sheet);
    const pct = 100 / 16;
    mark.style.cssText = `left:${(cur & 15) * pct}%;top:${(cur >> 4) * pct}%;width:${(pct * size) / 8}%;height:${(pct * size) / 8}%`;
    label.textContent = `图案 ${cur}（0x${hex(cur)}）　地址 0x${hex(MEM.TILES + cur * 32, 4)}`;
    const hit = app.build.chunks.some((k) => k.addr < MEM.TILES + 8192 && k.addr + k.data.length > MEM.TILES);
    note.textContent = hit ? '注意：这个程序用 .pix 在代码里定义了部分图案，重新运行时会以代码为准。' : '';
  };
  const changed = () => { draw(); app.redraw(); };

  const undo = createUndo('tiles', (i, v) => app.poke('tiles', i, v), changed);
  const { snap } = undo;
  const act = (f: () => void) => () => { snap(); f(); changed(); };
  const transform = (f: (x: number, y: number) => [number, number]) => act(() => {
    const a = grab();
    paste(a.map((_, i) => { const [x, y] = f(i % size, (i / size) | 0); return a[((y + size) % size) * size + ((x + size) % size)]; }));
  });

  const flood = (x: number, y: number, color: number) => {
    const from = get(x, y);
    if (from === color) return;
    const q = [[x, y]];
    while (q.length) {
      const [a, b] = q.pop()!;
      if (a < 0 || b < 0 || a >= size || b >= size || get(a, b) !== from) continue;
      put(a, b, color);
      q.push([a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]);
    }
  };
  let last: [number, number] | null = null;
  let erase = false;
  const at = (e: PointerEvent): [number, number] => {
    const r = big.getBoundingClientRect();
    const f = (v: number) => Math.max(0, Math.min(size - 1, Math.floor(v * size)));
    return [f((e.clientX - r.left) / r.width), f((e.clientY - r.top) / r.height)];
  };
  big.addEventListener('contextmenu', (e) => e.preventDefault());
  big.addEventListener('pointerdown', (e) => {
    big.setPointerCapture(e.pointerId);
    const [x, y] = at(e);
    if (tool === 'pick' || e.altKey) return setColor(get(x, y));
    snap();
    erase = e.button === 2;
    if (tool === 'fill') { flood(x, y, erase ? 0 : color); return changed(); }
    last = [x, y];
    put(x, y, erase ? 0 : color);
    changed();
  });
  big.addEventListener('pointermove', (e) => {
    if (!last) return;
    // 补上快速移动时跳过的格子
    const [x, y] = at(e);
    const n = Math.max(Math.abs(x - last[0]), Math.abs(y - last[1]));
    if (!n) return;
    for (let i = 1; i <= n; i++) put(Math.round(last[0] + ((x - last[0]) * i) / n), Math.round(last[1] + ((y - last[1]) * i) / n), erase ? 0 : color);
    last = [x, y];
    changed();
  });
  for (const ev of ['pointerup', 'pointercancel'] as const) big.addEventListener(ev, () => { last = null; });
  sheet.addEventListener('pointerdown', (e) => {
    const r = sheet.getBoundingClientRect();
    cur = Math.floor(((e.clientX - r.left) / r.width) * 16) + Math.floor(((e.clientY - r.top) / r.height) * 16) * 16;
    draw();
  });

  // —— 与外部画图软件交换 ——
  const importImage = async (f: File) => {
    const bmp = await createImageBitmap(f, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).catch(() => null);
    if (!bmp) return toast('这个文件不是浏览器能打开的图片', true);
    const { w, h: hh } = fitImage(bmp.width, bmp.height);
    const cv = h('canvas', { width: w, height: hh });
    const c = cv.getContext('2d')!;
    c.imageSmoothingEnabled = false;
    c.drawImage(bmp, 0, 0, w, hh);
    const { tiles, cut } = placeImage(app.cart.tiles, cur, c.getImageData(0, 0, w, hh).data, w, hh);
    snap();
    tiles.forEach((v, i) => app.poke('tiles', i, v));
    changed();
    toast(`已从图案 ${cur} 开始放入 ${w}×${hh} 的图片${w < bmp.width ? `（原图 ${bmp.width}×${bmp.height}，已缩小）` : ''}${cut ? '，超出图案表的部分被裁掉了' : ''}`);
  };
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, class: 'tile-file', onchange: () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) void importImage(f);
  } });
  const exportSheet = () => {
    const cv = h('canvas', { width: 128, height: 128 });
    cv.getContext('2d')!.putImageData(new ImageData(sheetPixels(app.cart.tiles), 128, 128), 0, 0);
    saveCanvas(cv, `${fileName(app.cart)}-图案.png`);
  };

  const swatches = css.map((c, i) => h('button', { class: 'swatch', style: `background:${i ? c : ''}`, title: i ? `${i} ${PALETTE_NAMES[i]}` : '0 透明', 'aria-label': `颜色 ${i} ${PALETTE_NAMES[i]}`, onclick: () => setColor(i) }));
  const setColor = (i: number) => {
    color = i;
    swatches.forEach((s, k) => s.classList.toggle('on', k === i));
    if (tool === 'pick') setTool('pen');
  };
  const tools = ([['pen', '画笔'], ['fill', '填充'], ['pick', '取色']] as const).map(([k, n]) => ({ k, el: h('button', { onclick: () => setTool(k) }, n) }));
  const setTool = (k: typeof tool) => { tool = k; tools.forEach((x) => x.el.classList.toggle('on', x.k === k)); };
  const sizes = [8, 16].map((n) => ({ n, el: h('button', { onclick: () => { size = n; sizes.forEach((s) => s.el.classList.toggle('on', s.n === n)); draw(); } }, `${n}×${n}`) }));
  sizes[0].el.classList.add('on');
  setColor(1);
  setTool('pen');

  const el = h('section', { class: 'pane sprites', tabindex: '-1' },
    h('div', { class: 'spr-edit' },
      h('div', { class: 'row' }, h('span', { class: 'seg' }, tools.map((x) => x.el)), h('span', { class: 'seg' }, sizes.map((s) => s.el))),
      big,
      h('div', { class: 'swatches' }, swatches),
      h('div', { class: 'row' },
        h('button', { onclick: transform((x, y) => [size - 1 - x, y]) }, '左右翻转'), h('button', { onclick: transform((x, y) => [x, size - 1 - y]) }, '上下翻转'),
        h('button', { onclick: transform((x, y) => [y, size - 1 - x]) }, '旋转'),
        h('span', { class: 'seg' }, h('button', { title: '左移', onclick: transform((x, y) => [x + 1, y]) }, '←'), h('button', { title: '右移', onclick: transform((x, y) => [x - 1, y]) }, '→'),
        h('button', { title: '上移', onclick: transform((x, y) => [x, y + 1]) }, '↑'), h('button', { title: '下移', onclick: transform((x, y) => [x, y - 1]) }, '↓'))),
      h('div', { class: 'row' },
        h('button', { onclick: () => { clip = grab(); toast('已复制图案'); } }, '复制'),
        h('button', { onclick: () => (clip && clip.length === size * size ? act(() => paste(clip!))() : toast('先复制一个同样大小的图案')) }, '粘贴'),
        h('button', { onclick: act(() => paste(new Array(size * size).fill(0))) }, '清空'), undo.buttons())),
    h('div', { class: 'spr-sheet' }, h('div', { class: 'row' }, label), h('div', { class: 'sheet-wrap' }, sheet, mark), note,
      h('div', { class: 'row' }, h('button', { title: '从选中的图案开始放入，颜色自动换成最接近的；透明处保持透明', onclick: () => file.click() }, '导入图片'), h('button', { title: '128×128 的 PNG，可以用别的画图软件修改后再导入', onclick: exportSheet }, '导出图案表'), file),
      h('p', { class: 'hint' }, '左键画，右键擦，Alt 点击取色。精灵和图块共用这 256 个图案，程序运行时修改会立刻出现在画面上。16×16 模式对应属性 SPR_BIG。')));
  el.addEventListener('keydown', (e) => { undo.key(e); });
  app.on('cart', () => { undo.clear(); draw(); });
  app.on('build', draw);
  return el;
}
