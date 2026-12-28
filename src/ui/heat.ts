/** 热力图：每个像素代表一字节内存；旁边列出最耗时的代码行 */
import { HW, MEM } from '../core/hw';
import { hex } from '../core/cpu';
import { app } from './app';
import { h } from './dom';

/** 地址 → 图上的像素编号。每 256 字节一页画成 16×16 的小方块，这样短小的程序也看得清 */
const pixelOf = (a: number) => ((a >> 12) << 12) | (((a >> 4) & 15) << 8) | (((a >> 8) & 15) << 4) | (a & 15);

export function createHeat(goto: (line: number) => void): HTMLElement {
  const cv = h('canvas', { width: 256, height: 256, class: 'heat-map', 'aria-label': '64KB 内存访问热力图' });
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(256, 256);
  const heat = new Float32Array(65536 * 3);
  const info = h('p', { class: 'heat-info' }, '把鼠标移到图上，查看对应的地址');
  const list = h('div', { class: 'hot-lines' });
  const total = h('p', { class: 'hint' });
  const cycles = new Float64Array(65536);
  let frames = 0;

  const regions = ([['程序', MEM.CODE], ['数据段', MEM.DATA], ['位图画面', MEM.SCREEN], ['图案', MEM.TILES], ['地图、精灵、寄存器', MEM.MAP], ['自由内存与栈', MEM.RAM]] as const).map(([n, a]) => h('span', { style: `top:${(a / 65536) * 100}%` }, n));
  const el = h('section', { class: 'pane heat' },
    h('div', { class: 'heat-left' },
      h('p', { class: 'legend' }, h('i', { style: 'background:#ff5a36' }), '执行', h('i', { style: 'background:#5fd35f' }), '读取', h('i', { style: 'background:#4b8dff' }), '写入'),
      h('div', { class: 'heat-wrap' }, cv, h('div', { class: 'regions' }, regions)), info),
    h('div', { class: 'heat-right' }, h('h2', null, '最耗时的代码行'), total, list));

  cv.addEventListener('pointermove', (e) => {
    const r = cv.getBoundingClientRect();
    const px = (Math.min(255, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * 256))) << 8) | Math.min(255, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * 256)));
    const a = pixelOf(px); // 这个换位是对称的，正反都用同一个函数
    let best = '';
    let at = -1;
    for (const s of [...app.loaded.symbols.values()]) if (s.kind !== 'const' && s.value <= a && s.value > at) { at = s.value; best = s.name; }
    for (const x of HW) if (x.value >= 0x8000 && x.value <= a && x.value > at) { at = x.value; best = x.name; }
    info.textContent = `0x${hex(a, 4)}　值 ${app.machine.mem[a]}${best ? `　${best}${a > at ? '+' + (a - at) : ''}` : ''}`;
  });

  app.on('frame', () => {
    const on = !!el.offsetParent;
    const m = app.machine;
    if (!on) { m.profile = null; return; }
    if (!m.profile) { m.startProfile(); heat.fill(0); cycles.fill(0); frames = 0; return; }
    if (!app.running || ++frames % 6) return;
    const p = m.profile;
    [p.exec, p.read, p.write].forEach((src, k) => {
      for (let i = 0; i < 65536; i++) {
        const o = i * 3 + k;
        heat[o] = heat[o] * 0.75 + (src[i] ? 60 + 28 * Math.log2(1 + src[i]) : 0) * 0.5;
      }
      src.fill(0);
    });
    for (let i = 0; i < 65536; i++) {
      const e = heat[i * 3], r = heat[i * 3 + 1] - e, w = heat[i * 3 + 2]; // 取指也算读取，扣掉执行部分
      const base = (m.mem[i] ? 48 : 28) + ((i >> 8) & 1 ? 4 : 0);
      const o = pixelOf(i) * 4;
      img.data[o] = base + e + w * 0.25;
      img.data[o + 1] = base + e * 0.3 + Math.max(0, r) + w * 0.5;
      img.data[o + 2] = base + w * 1.3;
      img.data[o + 3] = 255;
      cycles[i] = cycles[i] * 0.9 + p.cycles[i];
    }
    p.cycles.fill(0);
    ctx.putImageData(img, 0, 0);
    if (frames % 24) return;
    const byLine = new Map<number, number>();
    let sum = 0;
    for (let i = 0; i < 65536; i++) {
      if (!cycles[i]) continue;
      sum += cycles[i];
      const l = app.loaded.addrLine.get(i);
      if (l) byLine.set(l, (byLine.get(l) ?? 0) + cycles[i]);
    }
    const src = app.cart.source.split('\n');
    const top = [...byLine].sort((a, b) => b[1] - a[1]).slice(0, 14);
    total.textContent = `CPU 每帧忙碌 ${m.busy} 周期，占预算 ${((m.busy / 81920) * 100).toFixed(1)}%。点一行可跳到代码。`;
    list.replaceChildren(...top.map(([l, c]) => h('button', { onclick: () => goto(l) },
      h('span', { class: 'n' }, String(l)), h('code', null, (src[l - 1] ?? '').trim().slice(0, 60)), h('b', null, ((c / sum) * 100).toFixed(1) + '%'), h('i', { style: `width:${(c / top[0][1]) * 100}%` }))));
  });
  return el;
}
