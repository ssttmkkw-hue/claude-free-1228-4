/** CHIP-8 页面：同一套架构下的另一台机器 */
import { CH, CHIP8_DEMOS, CLASSIC, CW, Chip8, MODERN } from '../core/chip8';
import { app } from './app';
import { h, toast } from './dom';

/** 电脑键盘左侧 4×4 对应原版十六进制键盘 */
const LAYOUT = ['1', '2', '3', 'C', '4', '5', '6', 'D', '7', '8', '9', 'E', 'A', '0', 'B', 'F'];
const CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyZ', 'KeyX', 'KeyC', 'KeyV'];

export function createChip8(): { el: HTMLElement; open(f: File): Promise<void> } {
  const vm = new Chip8();
  let rom = CHIP8_DEMOS[0].rom;
  let on = false, last = 0, beeping = false;
  const cv = h('canvas', { width: CW, height: CH, tabindex: '0', class: 'c8-screen', 'aria-label': 'CHIP-8 屏幕，点击后可用键盘操作' });
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(CW, CH);
  const status = h('p', { class: 'heat-info' });
  const help = h('p', { class: 'hint' }, CHIP8_DEMOS[0].help);
  const speed = h('input', { type: 'range', min: '4', max: '60', value: '12', 'aria-label': '速度' });

  const paint = () => {
    vm.screen.forEach((p, i) => img.data.set(p ? [247, 197, 49, 255] : [42, 34, 36, 255], i * 4));
    ctx.putImageData(img, 0, 0);
    status.textContent = vm.fault || `PC ${vm.pc.toString(16).toUpperCase()}　I ${vm.i.toString(16).toUpperCase()}　V ${[...vm.v].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' ')}`;
  };
  const tick = (now: number) => {
    if (!on) return;
    requestAnimationFrame(tick);
    if (now - last > 200) last = now - 17;
    for (; now - last >= 1000 / 60 - 1; last += 1000 / 60) vm.frame(+speed.value);
    if (vm.sound > 0 !== beeping) {
      beeping = vm.sound > 0;
      app.speaker.play([440, beeping ? 9 : 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    }
    paint();
    if (vm.fault) stop();
  };
  const start = () => {
    if (app.running) app.stop();
    if (vm.fault) vm.load(rom); // 出错后没法接着跑，从头再来
    void app.speaker.start();
    if (!on) { on = true; last = performance.now(); requestAnimationFrame(tick); }
    btn.textContent = '暂停';
    cv.focus({ preventScroll: true });
  };
  const stop = () => {
    if (!on) return;
    on = beeping = false;
    app.speaker.silence();
    btn.textContent = '继续';
  };
  const open = async (f: File) => {
    if (load(new Uint8Array(await f.arrayBuffer()))) help.textContent = `正在运行 ${f.name}。如果画面不对，试试切换兼容模式。`;
  };
  const load = (r: Uint8Array) => {
    try {
      vm.quirks = mode.value === 'modern' ? MODERN : CLASSIC;
      vm.load(r);
      rom = r;
      start();
      return true;
    } catch (e) {
      toast((e as Error).message, true);
      return false;
    }
  };
  const btn = h('button', { onclick: () => (on ? stop() : start()) }, '开始');
  const mode = h('select', { 'aria-label': '兼容模式', onchange: () => load(rom) }, h('option', { value: 'classic' }, '1977 原版行为'), h('option', { value: 'modern' }, '后期改良行为'));
  const file = h('input', { type: 'file', accept: '.ch8,.c8,.rom,.bin', hidden: true, onchange: () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) void open(f);
  } });

  const pads = LAYOUT.map((k) => {
    const bit = 1 << parseInt(k, 16);
    const b = h('button', { 'aria-label': '按键 ' + k, tabindex: '-1' }, k);
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); vm.keys |= bit; });
    for (const ev of ['pointerup', 'pointercancel'] as const) b.addEventListener(ev, () => { vm.keys &= ~bit; });
    return b;
  });
  const key = (e: KeyboardEvent, down: boolean) => {
    const i = CODES.indexOf(e.code);
    if (i < 0 || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const bit = 1 << parseInt(LAYOUT[i], 16);
    vm.keys = down ? vm.keys | bit : vm.keys & ~bit;
    pads[i].classList.toggle('on', down);
  };
  cv.addEventListener('keydown', (e) => key(e, true));
  cv.addEventListener('keyup', (e) => key(e, false));
  cv.addEventListener('blur', () => { vm.keys = 0; pads.forEach((p) => p.classList.remove('on')); });

  const el = h('section', { class: 'pane c8' },
    h('div', { class: 'row' }, CHIP8_DEMOS.map((d) => h('button', { onclick: () => { help.textContent = d.help; speed.value = String(d.speed); load(d.rom); } }, d.name)), h('button', { onclick: () => file.click() }, '打开 .ch8 文件'), file, btn, h('button', { onclick: () => load(rom) }, '重新开始')),
    cv, status, help,
    h('div', { class: 'c8-foot' },
      h('div', { class: 'c8-pad' }, pads),
      h('div', { class: 'c8-info' }, h('label', { class: 'num' }, '速度', speed), mode,
        h('p', { class: 'hint' }, 'CHIP-8 是 1977 年公开的虚拟机规格，只有 35 条指令。它和豆腐机共用同一种架构：独立核心、按帧推进、结果可复现。键盘左侧 1 到 V 的 4×4 区域对应它的十六进制键盘。'))));
  vm.load(rom);
  paint();
  app.on('run', () => { if (app.running) stop(); });
  app.on('show', () => { if (!el.offsetParent) stop(); });
  return { el, open };
}
