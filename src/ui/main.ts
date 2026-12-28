import './style.css';
import { EXAMPLES } from '../content/examples';
import { decodeCart, encodeCart, type Cart } from '../core/cart';
import { app } from './app';
import { createChip8 } from './chip8';
import { createConsole, muteButton } from './console';
import { createDebugger } from './debugger';
import { h, toast } from './dom';
import { CodeEditor } from './editor';
import { createHeat } from './heat';
import { createLibrary, createManual, createTutorial } from './panes';
import { exportCart, exportGif, exportHtml, exportPng, exportShot, readCarts } from './share';
import { createMap } from './map';
import { createMusic } from './music';
import { createSprites } from './sprites';
import { currentSlot, getPref, listSlots, loadSave, loadSlot, newId, saveSlot, setPref, storeSave } from './store';

const root = document.getElementById('app')!;
const packed = (window as unknown as { TOFU_CART?: string }).TOFU_CART;
if (packed) startPlayer(packed);
else startStudio();

/** 单文件网页里的播放器：只有主机，没有开发工具 */
function startPlayer(text: string) {
  app.standalone = true;
  const con = createConsole(true);
  const cart = decodeCart(text);
  document.title = cart.name;
  root.append(h('h1', { class: 'player-title' }, cart.name), con.el, h('p', { class: 'hint keys' }, '点一下屏幕后：方向键移动，Z / X 是 A / B，回车开始，Shift 选择'));
  app.open(cart, null);
  requestAnimationFrame(app.loop);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { app.flushRam(); app.speaker.silence(); } });
  addEventListener('pagehide', () => app.flushRam());
  Object.assign(window, { tofu: app });
}

function startStudio() {
const con = createConsole();

// —— 打开与导入 ——
const file = h('input', { type: 'file', accept: '.tofu,.json,.png,.html,.ch8,.c8', multiple: true, hidden: true, onchange: () => { void importFiles([...file.files ?? []]); file.value = ''; } });
async function importFiles(list: File[]) {
  if (!list.length) return;
  const rom = list.find((f) => /\.(ch8|c8)$/i.test(f.name));
  if (rom) {
    show('chip8');
    return chip8.open(rom);
  }
  try {
    const carts = (await Promise.all(list.map(readCarts))).flat();
    // 有 save 这一项的来自整架备份，即使只有一张也走下面的恢复
    if (carts.length === 1 && !('save' in carts[0])) {
      if (!app.open(carts[0], null)) return;
      app.touch(); // 导入后立即收进卡带架
      toast(`已导入「${carts[0].name}」`);
      return show('code');
    }
    // 一次导入多张：直接上架，跳过一模一样的，重复恢复备份也不会堆出副本
    app.flushSave();
    app.flushRam();
    const have = new Map<string, string>();
    for (const s of listSlots()) { const c = loadSlot(s.id); if (c) have.set(encodeCart(c), s.id); }
    let added = 0, same = 0;
    // 已有的游戏记录不覆盖，只补上缺的
    const restore = (id: string, save?: Uint8Array) => { if (save && !loadSave(id)) storeSave(id, save); };
    for (const c of carts) {
      const text = encodeCart(c);
      const old = have.get(text);
      if (old) { same++; restore(old, c.save); continue; }
      const id = newId();
      if (!saveSlot(id, c, false)) throw new Error(`浏览器空间不足，只导入了 ${added} 张`);
      restore(id, c.save);
      have.set(text, id);
      added++;
    }
    toast(`已导入 ${added} 张卡带${same ? `，跳过 ${same} 张已有的` : ''}`);
    show('shelf');
  } catch (e) {
    toast(`导入失败：${(e as Error).message}`, true);
  }
  app.emit('saved');
}
const openCart = (c: Cart, slot: string | null, run: boolean) => {
  if (!app.open(c, slot)) return;
  show('code');
  if (run) { app.run(); con.focus(); }
};

// —— 顶栏 ——
const name = h('input', { class: 'cart-name', 'aria-label': '卡带名字', maxlength: '40', oninput: () => { app.touch(); app.cart.name = name.value; } });
const runBtn = h('button', { class: 'primary', title: 'Ctrl+回车', onclick: () => { app.run(); if (app.running) con.focus(); } }, '▶ 运行');
const pauseBtn = h('button', { title: 'F8', onclick: () => app.toggle() }, '暂停');
const exportMenu = h('details', { class: 'menu' }, h('summary', null, '导出'), h('div', null, ([
  ['卡带文件', '.tofu，可再次编辑', () => exportCart(app.cart)],
  ['图片卡带', 'PNG 封面里藏着整个程序', () => exportPng(app.cart).catch((e: Error) => toast('导出失败：' + e.message, true))],
  ['单文件网页', '发给朋友，双击就能玩', () => exportHtml(app.cart)],
  ['动图', 'GIF，最近 5 秒的画面', () => exportGif()],
  ['画面截图', '512×512 PNG', () => exportShot()],
] as const).map(([t, d, f]) => h('button', { onclick: () => { exportMenu.open = false; void f(); } }, h('b', null, t), h('span', null, d)))));
addEventListener('pointerdown', (e) => { if (!exportMenu.contains(e.target as Node)) exportMenu.open = false; });
exportMenu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { exportMenu.open = false; exportMenu.querySelector('summary')!.focus(); } });
const step = () => (app.cart.lang === 'dou' ? app.stepLine() : app.step());
const header = h('header', null,
  h('div', { class: 'logo' }, h('span', { class: 'cube', 'aria-hidden': 'true' }), h('div', null, h('b', null, '豆腐机'), h('small', null, 'TOFU-8'))),
  name,
  h('div', { class: 'group' }, runBtn, pauseBtn,
    h('button', { title: 'F10：汇编执行一条指令，豆语执行一行', onclick: () => step() }, '单步'),
    h('button', { title: 'F11 或 Shift+F10：不进入函数：汇编把整个 CALL 当作一步，豆语走完整行', onclick: () => app.stepOver() }, '越过'),
    h('button', { title: '运行到下一帧', onclick: () => app.stepFrame() }, '下一帧')),
  h('div', { class: 'group end' }, muteButton(), h('button', { onclick: () => file.click() }, '导入'), exportMenu, file));

// —— 工作区标签页 ——
const editorBox = h('div', { class: 'editor-box' });
const status = h('button', { class: 'status', onclick: () => { const e = app.build.errors[0]; if (e) editor.goto(e.line, e.col); } });
const asmView = h('div', { class: 'asm-view', hidden: true, 'aria-label': '编译得到的汇编' });
const asmBtn = h('button', { class: 'asm-toggle', 'aria-pressed': 'false', onclick: () => { asmView.hidden = !asmView.hidden; setPref('asm', asmView.hidden ? '0' : '1'); drawAsm(); } }, '对照汇编');
const codePane = h('section', { class: 'pane code' }, h('div', { class: 'code-split' }, editorBox, asmView), h('div', { class: 'code-foot' }, status, asmBtn));
const editor = new CodeEditor(editorBox);
let asmRows: HTMLElement[] = [];
const drawAsm = () => {
  const dou = app.cart.lang === 'dou';
  asmBtn.hidden = !dou;
  if (!dou) asmView.hidden = true;
  asmBtn.setAttribute('aria-pressed', String(!asmView.hidden));
  asmBtn.classList.toggle('on', !asmView.hidden);
  if (asmView.hidden || !app.build.asmMap) return;
  if (!app.build.ok) return asmView.replaceChildren(h('p', { class: 'hint' }, '代码有错误，修好后这里会显示对应的汇编。'));
  asmRows = app.build.asm.split('\n').map((l, i) => {
    const from = app.build.asmMap![i + 1] || +(/^; (\d+)│/.exec(l)?.[1] ?? 0);
    return h('div', { class: l.startsWith(';') || l.includes('; ——') ? 'c' : /^\S+:$/.test(l) ? 'l' : '', 'data-line': from ? String(from) : null, onclick: () => from && editor.goto(from) }, l || ' ');
  });
  asmView.replaceChildren(...asmRows);
  markAsm(editor.view.state.doc.lineAt(editor.view.state.selection.main.head).number);
};
const markAsm = (line: number) => {
  if (asmView.hidden) return;
  let first: HTMLElement | null = null;
  for (const r of asmRows) {
    const on = r.dataset.line === String(line);
    r.classList.toggle('on', on);
    if (on) first ??= r;
  }
  if (first) asmView.scrollTop = first.offsetTop - asmView.clientHeight / 3;
};
editor.onLine = markAsm;
const goto = (n: number) => { show(tab === 'learn' ? 'learn' : 'code'); editor.goto(n); };

const chip8 = createChip8();
const panes: Record<string, { title: string; el: HTMLElement }> = {
  code: { title: '代码', el: codePane },
  sprite: { title: '精灵', el: createSprites() },
  map: { title: '地图', el: createMap() },
  music: { title: '音乐', el: createMusic() },
  learn: { title: '教程', el: createTutorial((c) => { if (app.open(c, null)) { app.run(); con.focus(); } }) },
  shelf: { title: '卡带架', el: createLibrary(openCart, () => file.click()) },
  heat: { title: '热力图', el: createHeat((n) => { show('code'); editor.goto(n); }) },
  chip8: { title: 'CHIP-8', el: chip8.el },
  manual: { title: '手册', el: createManual() },
};
let tab = '';
const tabBtns = Object.entries(panes).map(([k, p]) => ({ k, el: h('button', { role: 'tab', onclick: () => show(k) }, p.title) }));
function show(k: string) {
  if (!panes[k]) k = 'code';
  tab = k;
  setPref('tab', k);
  for (const [n, p] of Object.entries(panes)) p.el.hidden = n !== k && !(k === 'learn' && n === 'code');
  work.classList.toggle('split', k === 'learn');
  tabBtns.forEach((b) => b.el.setAttribute('aria-selected', String(b.k === k)));
  app.emit('show');
}
const work = h('div', { class: 'work' }, panes.learn.el, ...Object.entries(panes).filter(([k]) => k !== 'learn').map(([, p]) => p.el));

root.append(header, h('main', null,
  h('div', { class: 'left' }, h('nav', { class: 'tabs', role: 'tablist' }, tabBtns.map((b) => b.el)), work),
  h('div', { class: 'middle' }, con.el, h('p', { class: 'hint keys' }, '点一下屏幕后：方向键移动，Z / X 是 A / B，回车开始，Shift 选择')),
  createDebugger(goto)));

// —— 状态同步 ——
app.on('cart', () => { name.value = app.cart.name; asmView.hidden = app.cart.lang !== 'dou' || getPref('asm', '1') !== '1'; });
app.on('build', () => {
  const b = app.build;
  drawAsm();
  status.title = b.ok ? '' : '跳到出错的位置';
  status.className = 'status ' + (b.ok ? 'ok' : 'bad');
  status.textContent = b.ok ? `没有错误　机器码 ${b.size} 字节${app.cart.lang === 'dou' ? '　豆语' : ''}` : `第 ${b.errors[0].line} 行：${b.errors[0].msg}${b.errors.length > 1 ? `（共 ${b.errors.length} 处错误）` : ''}`;
});
app.on('saved', () => { if (name.value !== app.cart.name) name.value = app.cart.name; });
app.on('run', () => { pauseBtn.textContent = app.running ? '暂停' : '继续'; });

// —— 全局快捷键、拖放、收尾 ——
addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === 'Enter') { app.run(); if (app.running) con.focus(); }
  else if (mod && e.key.toLowerCase() === 's') {
    if (!app.slot) app.touch(); // 没改过的示例，明确要求保存时也收进卡带架
    if (app.flushSave()) toast('已保存到「我的卡带」（平时也会自动保存）');
  }
  else if (e.key === 'F8') app.toggle();
  else if ((e.key === 'F10' && e.shiftKey) || e.key === 'F11') app.stepOver();
  else if (e.key === 'F10') step();
  else return;
  e.preventDefault();
  e.stopPropagation();
}, true);
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); void importFiles([...e.dataTransfer.files]); } });
addEventListener('pagehide', () => { app.flushSave(); app.flushRam(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { app.flushSave(); app.flushRam(); app.speaker.silence(); } });
addEventListener('pointerdown', () => { if (app.running) void app.speaker.start(); });

const id = currentSlot();
const saved = id ? loadSlot(id) : null;
show(getPref('tab', 'code'));
if (saved) app.open(saved, id);
else {
  app.open(EXAMPLES[2].cart, null);
  app.run();
}
requestAnimationFrame(app.loop);

// 供自动化检查使用
Object.assign(window, { tofu: app, tofuEditor: editor });
}
