/** 主机外壳：屏幕、手柄按钮、键盘与触摸输入 */
import { app } from './app';
import { h, toast } from './dom';
import { getPref, setPref } from './store';

const KEYS: Record<string, number> = { ArrowUp: 1, ArrowDown: 2, ArrowLeft: 4, ArrowRight: 8, KeyZ: 16, KeyX: 32, Enter: 64, ShiftLeft: 128, ShiftRight: 128 };

/** 声音开关；选择会被记住 */
export function muteButton() {
  const b = h('button', { onclick: () => { app.speaker.setMuted(!app.speaker.muted); setPref('mute', app.speaker.muted ? '1' : '0'); sync(); } });
  const sync = () => { b.textContent = app.speaker.muted ? '已静音' : '声音'; b.setAttribute('aria-pressed', String(app.speaker.muted)); };
  sync();
  return b;
}

export function createConsole(player = false): { el: HTMLElement; focus(): void; screen: HTMLCanvasElement } {
  const cv = h('canvas', { width: 128, height: 128, tabindex: '0', class: 'screen', 'aria-label': '游戏屏幕，点击后可用键盘操作' });
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(128, 128);
  const status = h('span'), load = h('i'), led = h('span', { class: 'led' });
  const start = h('button', { class: 'cover', onclick: () => { app.run(); cv.focus(); } }, h('b', null, '▶'), '开机');

  // 键盘与触屏各记各的，合并后写入手柄
  let keys = 0;
  let stick = 0;
  const touch = new Map<number, number>();
  const held: { code: string; ch: number }[] = [];
  const buttons = new Map<number, HTMLElement>();
  const sync = () => {
    let p = keys | stick;
    touch.forEach((b) => (p |= b));
    app.pad = p;
    app.key = held.at(-1)?.ch ?? 0;
    buttons.forEach((el, b) => el.classList.toggle('down', (p & b) !== 0));
  };
  // 实体手柄：每帧查询一次，标准布局
  app.on('frame', () => {
    if (!app.running || !navigator.getGamepads) return;
    let s = 0;
    for (const g of navigator.getGamepads()) {
      if (!g?.connected) continue;
      const b = (i: number) => g.buttons[i]?.pressed;
      const [ax = 0, ay = 0] = g.axes;
      if (b(12) || ay < -0.5) s |= 1;
      if (b(13) || ay > 0.5) s |= 2;
      if (b(14) || ax < -0.5) s |= 4;
      if (b(15) || ax > 0.5) s |= 8;
      if (b(0) || b(3)) s |= 16;
      if (b(1) || b(2)) s |= 32;
      if (b(9)) s |= 64;
      if (b(8)) s |= 128;
    }
    if (s !== stick) { stick = s; sync(); }
  });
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

  // —— 时间轴 ——
  const range = h('input', { type: 'range', min: '0', max: '0', value: '0', 'aria-label': '时间轴：拖动回到过去', oninput: () => app.seek(+range.value) });
  const when = h('span', { class: 'when' });
  const time = h('div', { class: 'timeline' },
    h('button', { title: '退回一条指令', onclick: () => app.stepBack() }, '倒退一步'),
    h('button', { title: '上一帧', 'aria-label': '上一帧', onclick: () => app.seek(app.machine.frame - 1) }, '◀'), range,
    h('button', { title: '重演下一帧', 'aria-label': '重演下一帧', onclick: () => app.seek(app.machine.frame + 1) }, '▶'), when);
  const syncTime = () => {
    const { history: hs, machine: m } = app;
    range.min = String(hs.start);
    range.max = String(Math.max(hs.end, m.frame));
    range.value = String(m.frame);
    when.textContent = `${((m.frame - Math.max(hs.end, m.frame)) / 60).toFixed(1)} 秒`;
  };

  // —— 外观 ——
  const SKINS = [['tofu', '嫩豆腐'], ['matcha', '抹茶'], ['mapo', '麻婆'], ['sesame', '黑芝麻']];
  const skin = h('select', { 'aria-label': '外壳颜色', onchange: () => { setPref('skin', skin.value); look(); } }, SKINS.map(([v, n]) => h('option', { value: v }, n)));
  skin.value = getPref('skin', 'tofu');
  if (!skin.value) skin.value = 'tofu';
  const crt = h('button', { 'aria-pressed': 'false', onclick: () => { setPref('crt', getPref('crt', '0') === '1' ? '0' : '1'); look(); } }, '荧光屏');
  const look = () => {
    el.dataset.skin = skin.value;
    const on = getPref('crt', '0') === '1';
    el.classList.toggle('crt-on', on);
    crt.classList.toggle('on', on);
    crt.setAttribute('aria-pressed', String(on));
  };

  const glass = h('div', { class: 'glass' }, cv, h('div', { class: 'crt' }), start);
  const full = document.fullscreenEnabled && h('button', { title: '按 Esc 退出', onclick: () => {
    glass.requestFullscreen().then(() => cv.focus(), () => toast('浏览器不允许全屏', true));
  } }, '全屏');
  const wipe = h('button', { hidden: true, title: '清空这张卡带存下的记录（如最高分）', onclick: () => {
    if (!confirm(`清除「${app.cart.name}」的游戏存档？`)) return;
    app.clearRam();
    toast('存档已清除');
  } }, '清除存档');

  // 单文件网页没有顶栏，暂停和重开放在屏幕下方
  const pause = h('button', { hidden: true, onclick: () => { app.toggle(); if (app.running) cv.focus(); } });
  const again = h('button', { hidden: true, onclick: () => { app.run(); cv.focus(); } }, '重新开始');

  const el = h('div', { class: 'shell' },
    h('div', { class: 'bezel' }, glass, h('div', { class: 'bezel-foot' }, led, status, h('span', { class: 'load', title: 'CPU 忙碌程度' }, load))),
    h('div', { class: 'brand' }, h('b', null, '豆腐机'), ' TOFU-8'),
    h('div', { class: 'controls' },
      h('div', { class: 'dpad' }, btn(1, 'd-up', '', '上'), btn(4, 'd-left', '', '左'), h('span', { class: 'mid' }), btn(8, 'd-right', '', '右'), btn(2, 'd-down', '', '下')),
      h('div', { class: 'pills' }, h('label', null, btn(128, 'pill', '', '选择'), '选择'), h('label', null, btn(64, 'pill', '', '开始'), '开始')),
      h('div', { class: 'ab' }, btn(32, 'b', 'B', 'B 键'), btn(16, 'a', 'A', 'A 键'))));
  look();
  const wrap = h('div', { class: 'device' }, el, h('div', { class: 'extras' }, !player && time, h('div', { class: 'row looks' }, player && [pause, again], player && muteButton(), full, crt, skin, wipe)));

  let slow = 0;
  const paint = () => {
    if (!app.running || ++slow % 6 === 0) {
      syncTime();
      wipe.hidden = !app.started || !app.machine.saveRam().some(Boolean);
    }
    img.data.set(app.machine.screen);
    ctx.putImageData(img, 0, 0);
    const { machine: m } = app;
    const pct = Math.min(100, Math.round((m.busy / 81920) * 100));
    const s = !app.started ? '待机' : m.cpu.fault ? '出错停机' : m.cpu.halted ? '已停机' : app.running ? `${app.fps} 帧/秒　CPU ${pct}%` : `已暂停　第 ${m.frame} 帧　第 ${m.line} 行`;
    if (status.textContent !== s) status.textContent = s;
    if (m.cpu.halted) pause.hidden = true;
    load.style.width = (app.running ? pct : 0) + '%';
  };
  const state = () => {
    start.hidden = app.started;
    again.hidden = !app.started;
    pause.hidden = !app.started || app.machine.cpu.halted;
    pause.textContent = app.running ? '暂停' : '继续';
    led.classList.toggle('on', app.running);
    paint();
  };
  app.on('frame', paint);
  app.on('run', state);
  app.on('cart', () => setTimeout(state));
  return { el: wrap, focus: () => cv.focus({ preventScroll: true }), screen: cv };
}
