/** 教程、卡带架、手册三个页面 */
import { EXAMPLES } from '../content/examples';
import { LESSONS } from '../content/lessons';
import { manual } from '../content/manual';
import { newCart, type Cart } from '../core/cart';
import { app } from './app';
import { h, md, toast } from './dom';
import { exportCart } from './share';
import { deleteSlot, getPref, listSlots, loadSlot, newId, saveSlot, setPref } from './store';

export function createTutorial(openLesson: (c: Cart) => void): HTMLElement {
  let cur = Math.min(LESSONS.length - 1, +getPref('lesson', '0'));
  const done = new Set(getPref('lessonsDone', '').split(',').filter(Boolean));
  const nav = h('ol', { class: 'steps' });
  const body = h('article', { class: 'prose' });
  const el = h('section', { class: 'pane tutorial' }, nav, body);
  const show = (i: number) => {
    cur = i;
    setPref('lesson', String(i));
    const l = LESSONS[i];
    nav.replaceChildren(...LESSONS.map((x, k) => h('li', null, h('button', { class: (k === i ? 'on' : '') + (done.has(x.id) ? ' done' : ''), title: x.title, 'aria-label': `第 ${k + 1} 课 ${x.title}`, onclick: () => show(k) }, String(k + 1)))));
    const load = () => {
      done.add(l.id);
      setPref('lessonsDone', [...done].join(','));
      openLesson(l.cart);
      show(i);
    };
    body.innerHTML = `<p class="kicker">第 ${i + 1} 课，共 ${LESSONS.length} 课</p><h1>${l.title}</h1>`;
    body.append(h('button', { class: 'primary', onclick: load }, '载入代码并运行'), h('div', { html: md(l.text) }),
      h('div', { class: 'row lesson-nav' }, i > 0 && h('button', { onclick: () => show(i - 1) }, '← 上一课'), i < LESSONS.length - 1 && h('button', { onclick: () => show(i + 1) }, `下一课：${LESSONS[i + 1].title} →`)));
    el.scrollTop = 0;
  };
  show(cur);
  return el;
}

export function createLibrary(open: (c: Cart, slot: string | null, run: boolean) => void, pickFile: () => void): HTMLElement {
  const mine = h('div', { class: 'shelf' });
  const el = h('section', { class: 'pane library' },
    h('h2', null, '示例卡带'),
    h('p', { class: 'hint' }, '随便改，原版不会变：第一次修改时会自动另存到「我的卡带」。'),
    h('div', { class: 'shelf' }, EXAMPLES.map((e) => h('button', { class: 'cart-card', onclick: () => open(e.cart, null, true) }, h('b', null, e.title), h('span', null, e.blurb), e.cart.lang === 'dou' && h('em', null, '豆语')))),
    h('h2', null, '我的卡带'),
    h('div', { class: 'row' }, h('button', { onclick: () => open(newCart({ source: BLANK }), null, false) }, '新建汇编卡带'), h('button', { onclick: () => open(newCart({ source: BLANK_DOU, lang: 'dou' }), null, false) }, '新建豆语卡带'), h('button', { onclick: pickFile }, '从文件导入')),
    mine);
  const refresh = () => {
    const slots = listSlots();
    mine.replaceChildren(...(slots.length ? slots.map((s) => h('div', { class: 'cart-card mine' + (s.id === app.slot ? ' on' : '') },
      h('button', { class: 'open', onclick: () => { const c = loadSlot(s.id); if (c) open(c, s.id, false); else toast('这张卡带的数据损坏了', true); } }, h('b', null, s.name), h('span', null, `${s.lang === 'dou' ? '豆语' : '汇编'} · ${new Date(s.time).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`)),
      h('div', { class: 'row' },
        h('button', { onclick: () => { const c = loadSlot(s.id); if (c) { const cur = app.slot; saveSlot(newId(), { ...c, name: c.name + ' 副本' }); if (cur) setPrefCurrent(cur); refresh(); } } }, '复制'),
        h('button', { onclick: () => { const c = loadSlot(s.id); if (c) exportCart(c); } }, '导出'),
        h('button', { class: 'danger', onclick: () => {
          if (!confirm(`删除「${s.name}」？此操作无法撤销。`)) return;
          deleteSlot(s.id);
          if (app.slot === s.id) app.slot = null;
          refresh();
        } }, '删除')))) : [h('p', { class: 'hint' }, '还没有。修改任意示例或新建一张，就会出现在这里。')]));
  };
  app.on('saved', refresh);
  app.on('cart', refresh);
  refresh();
  return el;
}
const setPrefCurrent = (id: string) => { try { localStorage.setItem('tofu8:current', id); } catch { /* 忽略 */ } };

const BLANK = `; 新的卡带。按 Ctrl+回车 运行。

主循环:
    WAIT
    ; 在这里写点什么
    JMP 主循环
`;

const BLANK_DOU = `// 新的豆语卡带。按 Ctrl+回车 运行。

变量 x = 60, y = 60

循环 {
  等待
  如果 按住(左) { x -= 1 }
  如果 按住(右) { x += 1 }
  如果 按住(上) { y -= 1 }
  如果 按住(下) { y += 1 }

  清屏(11)
  方块(x, y, 8, 8, 1)
}
`;

export function createManual(): HTMLElement {
  const body = h('article', { class: 'prose', html: md(manual()) });
  const toc = h('nav', { class: 'toc', 'aria-label': '手册目录' }, [...body.querySelectorAll('h2')].map((x) => h('button', { onclick: () => x.scrollIntoView({ block: 'start' }) }, x.textContent)));
  return h('section', { class: 'pane manual' }, toc, body);
}
