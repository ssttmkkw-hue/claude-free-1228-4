import './style.css';
import { EXAMPLES } from '../content/examples';
import { decodeCart, type Cart } from '../core/cart';
import { app } from './app';
import { createConsole } from './console';
import { createDebugger } from './debugger';
import { h, toast } from './dom';
import { CodeEditor } from './editor';
import { createHeat } from './heat';
import { createLibrary, createManual, createTutorial } from './panes';
import { exportCart, exportHtml, exportPng, exportShot, readCartFile } from './share';
import { createSprites } from './sprites';
import { currentSlot, loadSlot, setPref } from './store';

const root = document.getElementById('app')!;
const packed = (window as unknown as { TOFU_CART?: string }).TOFU_CART;
if (packed) startPlayer(packed);
else startStudio();

/** 单文件网页里的播放器：只有主机，没有开发工具 */
function startPlayer(text: string) {
  const con = createConsole(true);
  const cart = decodeCart(text);
  root.append(h('h1', { class: 'player-title' }, cart.name), con.el, h('p', { class: 'hint keys' }, '点一下屏幕后：方向键移动，Z / X 是 A / B，回车开始'));
  app.open(cart, null);
  requestAnimationFrame(app.loop);
  document.addEventListener('visibilitychange', () => { if (document.hidden) app.speaker.silence(); });
  Object.assign(window, { tofu: app });
}

function startStudio() {
const con = createConsole();

// —— 打开与导入 ——
const file = h('input', { type: 'file', accept: '.tofu,.json,.png', hidden: true, onchange: () => { void importFiles(file.files); file.value = ''; } });
async function importFiles(list: FileList | null) {
  const f = list?.[0];
  if (!f) return;
  try {
    const cart = await readCartFile(f);
    app.open(cart, null);
    app.touch(); // 导入后立即收进卡带架
    toast(`已导入「${cart.name}」`);
    show('code');
  } catch (e) {
    toast(`导入失败：${(e as Error).message}`, true);
  }
}
const openCart = (c: Cart, slot: string | null, run: boolean) => {
  app.open(c, slot);
  show('code');
  if (run) { app.run(); con.focus(); }
};

// —— 顶栏 ——
const name = h('input', { class: 'cart-name', 'aria-label': '卡带名字', maxlength: '40', oninput: () => { app.cart.name = name.value; app.touch(); } });
const runBtn = h('button', { class: 'primary', title: 'Ctrl+回车', onclick: () => { app.run(); if (app.running) con.focus(); } }, '▶ 运行');
const pauseBtn = h('button', { title: 'F8', onclick: () => app.toggle() }, '暂停');
const mute = h('button', { 'aria-pressed': 'false', onclick: () => { app.speaker.setMuted(!app.speaker.muted); mute.textContent = app.speaker.muted ? '已静音' : '声音'; mute.setAttribute('aria-pressed', String(app.speaker.muted)); } }, '声音');
const exportMenu = h('details', { class: 'menu' }, h('summary', null, '导出'), h('div', null, ([
  ['卡带文件', '.tofu，可再次编辑', () => exportCart(app.cart)],
  ['图片卡带', 'PNG 封面里藏着整个程序', () => exportPng(app.cart).catch((e: Error) => toast('导出失败：' + e.message, true))],
  ['单文件网页', '发给朋友，双击就能玩', () => exportHtml(app.cart)],
  ['画面截图', '512×512 PNG', () => exportShot()],
] as const).map(([t, d, f]) => h('button', { onclick: () => { exportMenu.open = false; void f(); } }, h('b', null, t), h('span', null, d)))));
addEventListener('pointerdown', (e) => { if (!exportMenu.contains(e.target as Node)) exportMenu.open = false; });
const header = h('header', null,
  h('div', { class: 'logo' }, h('span', { class: 'cube', 'aria-hidden': 'true' }), h('div', null, h('b', null, '豆腐机'), h('small', null, 'TOFU-8'))),
  name,
  h('div', { class: 'group' }, runBtn, pauseBtn,
    h('button', { title: 'F10：执行一条指令，进入子程序', onclick: () => app.step() }, '单步'),
    h('button', { title: 'F11 或 Shift+F10：把整个 CALL 当作一步', onclick: () => app.stepOver() }, '越过'),
    h('button', { title: '运行到下一帧', onclick: () => app.stepFrame() }, '下一帧')),
  h('div', { class: 'group end' }, mute, h('button', { onclick: () => file.click() }, '导入'), exportMenu, file));

// —— 工作区标签页 ——
const editorBox = h('div', { class: 'editor-box' });
const status = h('button', { class: 'status', onclick: () => { const e = app.build.errors[0]; if (e) editor.goto(e.line, e.col); } });
const codePane = h('section', { class: 'pane code' }, editorBox, status);
const editor = new CodeEditor(editorBox);
const goto = (n: number) => { show(tab === 'learn' ? 'learn' : 'code'); editor.goto(n); };

const panes: Record<string, { title: string; el: HTMLElement }> = {
  code: { title: '代码', el: codePane },
  sprite: { title: '精灵', el: createSprites() },
  learn: { title: '教程', el: createTutorial((c) => { app.open(c, null); app.run(); con.focus(); }) },
  shelf: { title: '卡带架', el: createLibrary(openCart, () => file.click()) },
  heat: { title: '热力图', el: createHeat((n) => { show('code'); editor.goto(n); }) },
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
}
const work = h('div', { class: 'work' }, panes.learn.el, ...Object.entries(panes).filter(([k]) => k !== 'learn').map(([, p]) => p.el));

root.append(header, h('main', null,
  h('div', { class: 'left' }, h('nav', { class: 'tabs', role: 'tablist' }, tabBtns.map((b) => b.el)), work),
  h('div', { class: 'middle' }, con.el, h('p', { class: 'hint keys' }, '点一下屏幕后：方向键移动，Z / X 是 A / B，回车开始')),
  createDebugger(goto)));

// —— 状态同步 ——
app.on('cart', () => { name.value = app.cart.name; });
app.on('build', () => {
  const b = app.build;
  status.className = 'status ' + (b.ok ? 'ok' : 'bad');
  status.textContent = b.ok ? `没有错误　机器码 ${b.size} 字节　标签 ${[...b.symbols.values()].filter((s) => s.kind === 'label').length} 个` : `第 ${b.errors[0].line} 行：${b.errors[0].msg}${b.errors.length > 1 ? `（共 ${b.errors.length} 处错误）` : ''}`;
});
app.on('run', () => { pauseBtn.textContent = app.running ? '暂停' : '继续'; });

// —— 全局快捷键、拖放、收尾 ——
addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === 'Enter') { app.run(); if (app.running) con.focus(); }
  else if (mod && e.key.toLowerCase() === 's') { app.flushSave(); toast('已保存在浏览器里（平时也会自动保存）'); }
  else if (e.key === 'F8') app.toggle();
  else if ((e.key === 'F10' && e.shiftKey) || e.key === 'F11') app.stepOver();
  else if (e.key === 'F10') app.step();
  else return;
  e.preventDefault();
  e.stopPropagation();
}, true);
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); void importFiles(e.dataTransfer.files); } });
addEventListener('pagehide', () => app.flushSave());
document.addEventListener('visibilitychange', () => { if (document.hidden) { app.flushSave(); app.speaker.silence(); } });
addEventListener('pointerdown', () => { if (app.running) void app.speaker.start(); });

const id = currentSlot();
const saved = id ? loadSlot(id) : null;
show(localStorageTab());
if (saved) app.open(saved, id);
else {
  app.open(EXAMPLES[2].cart, null);
  app.run();
}
requestAnimationFrame(app.loop);

function localStorageTab() {
  try { return localStorage.getItem('tofu8:pref:tab') ?? 'code'; } catch { return 'code'; }
}
// 供自动化检查使用
Object.assign(window, { tofu: app, tofuEditor: editor });
}
