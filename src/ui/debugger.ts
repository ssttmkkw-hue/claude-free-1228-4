/** 调试面板：寄存器、反汇编、栈、变量、内存 */
import { disasm } from '../core/asm';
import { hex } from '../core/cpu';
import { HW, MEM } from '../core/hw';
import { app } from './app';
import { h, toast } from './dom';
import { varText } from './editor';

const ROWS = 14;
const COLS = 8;

export function createDebugger(gotoLine: (n: number) => void): HTMLElement {
  const regs = Array.from({ length: 8 }, (_, i) => {
    const v = h('b'), d = h('small');
    const el = h('button', { class: 'reg', title: `R${i}：点击修改`, onclick: () => editReg(i) }, h('span', null, 'R' + i), v, d);
    return { el, v, d, old: -1 };
  });
  const wide = ['PC', 'SP', 'P0', 'P1', 'P2', 'P3'].map((n) => ({ n, v: h('b') }));
  const flags = (['Z', 'N', 'C', 'I'] as const).map((n) => ({ n, el: h('span', { class: 'flag', title: { Z: '零：上次结果为 0', N: '负：结果最高位为 1', C: '进位 / 借位', I: '允许中断' }[n] }, n) }));
  const dis = h('div', { class: 'dis', role: 'list' });
  const stack = h('div', { class: 'stack' });
  const vars = h('div', { class: 'vars' });
  const memEl = h('div', { class: 'hex' });
  let base: number = MEM.RAM;

  const editReg = (i: number) => {
    if (app.running) return toast('请先暂停再修改寄存器');
    const s = prompt(`R${i} 的新值（0–255，可写 0x1F）`, String(app.machine.cpu.r[i]));
    if (s === null) return;
    const n = s.trim() ? Number(s) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > 255) return toast('请输入 0–255 之间的整数', true);
    { app.machine.cpu.r[i] = n; app.history.mark(); refresh(); }
  };

  const addr = h('input', { class: 'addr', 'aria-label': '内存地址', value: 'D000', maxlength: '6', size: '6', onchange: () => {
    const s = addr.value.trim();
    const sym = app.loaded.symbols.get(s)?.value ?? HW.find((x) => x.name === s.toUpperCase())?.value;
    const n = sym ?? parseInt(s.replace(/^(0x|\$)/i, ''), 16);
    if (Number.isNaN(n)) return toast('请输入十六进制地址或变量名', true);
    setBase(n);
  } });
  const setBase = (n: number) => {
    base = Math.max(0, Math.min(65536 - ROWS * COLS, n & ~(COLS - 1)));
    addr.value = hex(base, 4);
    refresh();
  };
  const jump = h('select', { 'aria-label': '跳到内存区', onchange: () => setBase(+jump.value) },
    [['自由内存', MEM.RAM], ['程序', 0], ['数据段', MEM.DATA], ['显存', MEM.SCREEN], ['图案', MEM.TILES], ['地图', MEM.MAP], ['精灵表', MEM.SPRITES], ['调色板', MEM.PALETTE], ['硬件寄存器', MEM.IO], ['存档区', MEM.SAVE], ['栈顶', 0xff90]].map(([n, v]) => h('option', { value: String(v) }, String(n))));

  // 内存表格只建一次，刷新时改文字
  const cells: HTMLElement[] = [];
  const heads: HTMLElement[] = [];
  const texts: HTMLElement[] = [];
  const prev = new Int16Array(ROWS * COLS).fill(-1);
  let prevBase = -1;
  for (let r = 0; r < ROWS; r++) {
    const hd = h('span', { class: 'hx-a' });
    heads.push(hd);
    memEl.append(hd);
    for (let c = 0; c < COLS; c++) {
      const cell = h('button', { class: 'hx', onclick: () => editMem(base + r * COLS + c), oncontextmenu: (e: Event) => {
        e.preventDefault();
        const a = base + r * COLS + c;
        const w = app.machine.watch;
        if (w.has(a)) w.delete(a);
        else { w.add(a); toast(`开始监视 0x${hex(a, 4)}：被写入时自动暂停`); }
        refresh();
      } });
      cells.push(cell);
      memEl.append(cell);
    }
    const tx = h('span', { class: 'hx-t' });
    texts.push(tx);
    memEl.append(tx);
  }
  memEl.addEventListener('wheel', (e) => { e.preventDefault(); setBase(base + Math.sign(e.deltaY) * COLS * 4); }, { passive: false });
  const editMem = (a: number) => {
    const s = prompt(`地址 0x${hex(a, 4)} 的新值（十六进制）`, hex(app.machine.mem[a]));
    if (s === null) return;
    if (!/^\s*(0x|\$)?[\da-f]{1,2}\s*$/i.test(s)) return toast('请输入 00–FF 之间的十六进制数', true);
    const n = parseInt(s.replace('$', ''), 16);
    app.machine.write(a, n);
    app.history.mark();
    app.redraw();
    refresh();
  };

  const el = h('section', { class: 'debug', 'aria-label': '调试器' },
    h('div', { class: 'dbg-block' },
      h('h3', null, '寄存器', h('span', { class: 'flags' }, flags.map((f) => f.el))),
      h('div', { class: 'regs' }, regs.map((r) => r.el)),
      h('div', { class: 'wide' }, wide.map((w) => h('span', null, w.n, ' ', w.v)))),
    h('div', { class: 'dbg-block' }, h('h3', null, '反汇编'), dis),
    h('div', { class: 'dbg-two' },
      h('div', { class: 'dbg-block' }, h('h3', null, '变量'), vars),
      h('div', { class: 'dbg-block' }, h('h3', null, '栈'), stack)),
    h('div', { class: 'dbg-block' }, h('h3', null, '内存', h('span', { class: 'mem-nav' }, jump, addr,
      h('button', { title: '上一页', onclick: () => setBase(base - ROWS * COLS) }, '▲'), h('button', { title: '下一页', onclick: () => setBase(base + ROWS * COLS) }, '▼'))), memEl,
      h('p', { class: 'hint' }, '左键改写，右键监视写入，滚轮翻页')));

  /** 从已知的指令边界开始反汇编，让 PC 前面也能显示几条 */
  const listing = (pc: number) => {
    const known = [...app.loaded.addrLine.keys()].sort((a, b) => a - b);
    const i = known.indexOf(pc);
    let a = i >= 0 ? known[Math.max(0, i - 3)] : pc;
    if (pc - a > 24) a = pc;
    const out: number[] = [];
    while (out.length < 11 && a < 65536) {
      out.push(a);
      a += disasm((x) => app.machine.mem[x & 0xffff], a).size;
    }
    return out;
  };

  let names = new Map<number, string>();
  let namesOf: unknown = null;
  const nameOf = (a: number) => {
    // 跟着「机器里正在跑的那一版」走，而不是编辑器里的
    if (namesOf !== app.loaded) {
      namesOf = app.loaded;
      names = new Map();
      for (const x of HW) if (x.value >= 0x8000) names.set(x.value, x.name);
      for (const s of app.loaded.symbols.values()) if (s.kind !== 'const') names.set(s.value, s.name);
    }
    return names.get(a);
  };

  function refresh() {
    const m = app.machine;
    const { cpu } = m;
    regs.forEach((r, i) => {
      const v = cpu.r[i];
      r.v.textContent = hex(v);
      r.d.textContent = String(v);
      r.el.classList.toggle('changed', !app.running && r.old !== v && r.old >= 0);
      r.old = v;
    });
    const w = [cpu.pc, cpu.sp, 0, 1, 2, 3].map((v, i) => (i < 2 ? v : cpu.pair(v)));
    wide.forEach((x, i) => (x.v.textContent = hex(w[i], 4)));
    flags.forEach((f) => f.el.classList.toggle('on', cpu[f.n.toLowerCase() as 'z' | 'n' | 'c' | 'i']));

    dis.replaceChildren(...listing(cpu.pc).map((a) => {
      const d = disasm((x) => m.mem[x & 0xffff], a, nameOf);
      const line = app.loaded.addrLine.get(a);
      return h('button', { class: 'dis-row' + (a === cpu.pc ? ' pc' : '') + (m.breakpoints.has(a) ? ' bp' : ''), title: line ? `跳到第 ${line} 行` : '', onclick: () => line && gotoLine(line) },
        h('span', { class: 'hx-a' }, hex(a, 4)), h('span', { class: 'dis-b' }, d.bytes.map((b) => hex(b)).join(' ')), h('span', null, d.text));
    }));

    const vs = [...app.loaded.symbols.values()].filter((s) => s.kind === 'var');
    vars.replaceChildren(...(vs.length ? vs.map((s) => h('button', { onclick: () => setBase(s.value), title: `在内存中查看 ${s.name}` }, h('span', null, s.name), h('b', null, varText(s)))) : [h('p', { class: 'hint' }, '用 .var 定义的变量会列在这里')]));

    const st: HTMLElement[] = [];
    if (cpu.sp) for (let a = cpu.sp; a < 65536 && st.length < 24; a++) st.push(h('span', { title: hex(a, 4) }, hex(m.mem[a])));
    stack.replaceChildren(...(st.length ? st : [h('p', { class: 'hint' }, '空')]));

    for (let r = 0; r < ROWS; r++) {
      heads[r].textContent = hex(base + r * COLS, 4);
      let s = '';
      for (let c = 0; c < COLS; c++) {
        const k = r * COLS + c;
        const v = m.mem[base + k];
        s += v > 32 && v < 127 ? String.fromCharCode(v) : '·';
        const cell = cells[k];
        if (prev[k] !== v || prevBase !== base) cell.textContent = hex(v);
        cell.className = 'hx' + (v ? '' : ' zero') + (prevBase === base && prev[k] !== v ? ' changed' : '') + (m.watch.has(base + k) ? ' watch' : '') + (base + k === cpu.sp ? ' sp' : '');
        prev[k] = v;
      }
      texts[r].textContent = s;
    }
    prevBase = base;
  }

  // 运行时降低刷新频率，避免喧宾夺主
  let next = 0;
  app.on('frame', () => {
    if (!el.offsetParent) return;
    const now = performance.now();
    if (app.running && now < next) return;
    next = now + 120;
    refresh();
  });
  app.on('stop', refresh);
  app.on('build', refresh);
  return el;
}
