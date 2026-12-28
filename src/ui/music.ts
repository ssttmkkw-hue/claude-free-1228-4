/** 四轨音乐追踪器。试听使用独立的音效芯片，不影响正在运行的程序。 */
import { STEPS, PATTERNS, SONG_LOOP, SONG_STOP, apuFrame, apuSnapshot, apuWrite, newApu } from '../core/apu';
import { MEM } from '../core/hw';
import { noteName } from '../content/song';
import { app } from './app';
import { encodeWav, renderSong } from '../core/wav';
import { download, h, toast } from './dom';
import { fileName } from './share';
import { createUndo } from './undo';

const CHN = ['方波一', '方波二', '三角波', '噪声'];
/** 电脑键盘当琴键：下排是低八度，上排高八度 */
const KEYS = 'zsxdcvgbhnjm';
const KEYS2 = 'q2w3er5t6y7ui';

export function createMusic(): HTMLElement {
  let pat = 0, row = 0, ch = 0, oct = 4, ins = 0;
  /** 正在编辑和试听第几首曲子，从 1 数 */
  let song = 1;
  let play: null | { mem: Uint8Array; st: ReturnType<typeof newApu>; only: boolean; last: number; raf: number } = null;
  const M = () => app.cart.music;
  const off = (r: number, c: number) => 0x100 + (pat * STEPS + r) * 8 + c * 2;
  const poke = (o: number, v: number) => { app.poke('music', o, v); syncPreview(); };
  const undo = createUndo('music', poke, () => draw());
  const { snap } = undo;

  // —— 试听 ——
  const syncPreview = () => {
    if (!play) return;
    play.mem.set(M(), MEM.MUSIC);
    if (play.only) { play.mem[MEM.MUSIC + 1] = 1; play.mem[MEM.MUSIC + 2] = pat; }
  };
  const start = (only: boolean) => {
    stop();
    if (app.running) app.stop();
    void app.speaker.start();
    play = { mem: new Uint8Array(65536), st: newApu(), only, last: performance.now(), raf: 0 };
    for (let c = 0; c < 4; c++) play.mem[0xc623 + c * 8] = 2;
    syncPreview();
    apuWrite(play.mem, play.st, 0xc640, only ? 1 : song);
    const tick = (now: number) => {
      if (!play) return;
      play.raf = requestAnimationFrame(tick);
      for (; now - play.last >= 1000 / 60 - 1; play.last += 1000 / 60) {
        if (now - play.last > 200) play.last = now;
        apuFrame(play.mem, play.st);
      }
      if (!play.st.playing) return stop(); // 只放一遍的曲子放完了
      app.speaker.play(apuSnapshot(play.mem));
      if (!play.only) {
        const p = M()[2 + play.st.order] & 7;
        if (p !== pat) { pat = p; draw(); }
      }
      lit(play.st.step, play.st.order);
    };
    play.raf = requestAnimationFrame(tick);
    buttons();
  };
  const stop = () => {
    if (!play) return;
    cancelAnimationFrame(play.raf);
    play = null;
    app.speaker.silence();
    lit(-1, -1);
    buttons();
  };
  /** 输入音符时响一下 */
  let blip = 0;
  const hear = (n: number, c: number, i: number) => {
    if (play || !n || n === 255) return;
    if (app.running) return;
    void app.speaker.start();
    clearInterval(blip);
    const mem = new Uint8Array(65536), st = newApu();
    const b = 0xc620 + c * 8, a = 0x80 + i * 4;
    mem[b + 1] = M()[a]; mem[b + 2] = M()[a + 1]; mem[b + 3] = M()[a + 2]; mem[b + 6] = M()[a + 3];
    apuWrite(mem, st, b, n);
    let left = 24;
    blip = window.setInterval(() => {
      if (!left-- || play || app.running) { clearInterval(blip); if (!play && !app.running) app.speaker.silence(); return; }
      apuFrame(mem, st);
      app.speaker.play(apuSnapshot(mem));
    }, 16);
  };

  // —— 乐谱表格 ——
  const rows: HTMLElement[] = [];
  const cells: HTMLElement[][] = [];
  const grid = h('div', { class: 'trk', tabindex: '0', role: 'grid', 'aria-label': '乐谱，用方向键移动，字母键输入音符' }, h('div', { class: 'trk-head' }, h('span', null, ''), CHN.map((n) => h('span', null, n))));
  for (let r = 0; r < STEPS; r++) {
    const cs = CHN.map((_, c) => h('span', { class: 'trk-cell', onpointerdown: () => { row = r; ch = c; select(); } }));
    const el = h('div', { class: 'trk-row' + (r % 4 ? '' : ' beat') }, h('span', { class: 'n' }, String(r + 1)), cs);
    cells.push(cs);
    rows.push(el);
    grid.append(el);
  }
  const lit = (r: number, o: number) => {
    rows.forEach((x, i) => x.classList.toggle('lit', i === r));
    orderBtns().forEach((x, i) => x.classList.toggle('lit', i === o && !!play && !play.only));
  };
  const select = () => {
    cells.forEach((cs, r) => cs.forEach((c, k) => c.classList.toggle('sel', r === row && k === ch)));
    rows[row].scrollIntoView({ block: 'nearest' });
  };
  const enter = (n: number) => {
    snap();
    poke(off(row, ch), n);
    poke(off(row, ch) + 1, n && n !== 255 ? ins : 0);
    hear(n, ch, ins);
    row = (row + 1) % STEPS;
    draw();
  };
  grid.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const a = KEYS.indexOf(k), b = KEYS2.indexOf(k);
    const move: Record<string, [number, number]> = { arrowup: [-1, 0], arrowdown: [1, 0], arrowleft: [0, -1], arrowright: [0, 1], pageup: [-8, 0], pagedown: [8, 0] };
    if (move[k]) { row = (row + move[k][0] + STEPS) % STEPS; ch = (ch + move[k][1] + 4) % 4; select(); }
    else if (k === 'delete' || k === 'backspace') enter(0);
    else if (k === '.' || k === '1') enter(255);
    else if (k === ' ') { if (play) stop(); else start(true); }
    else if (k.length === 1 && a >= 0) enter(oct * 12 + 12 + a);
    else if (k.length === 1 && b >= 0) enter(oct * 12 + 24 + b);
    else return;
    e.preventDefault();
  });

  // —— 屏幕琴键 ——
  const piano = h('div', { class: 'piano' }, Array.from({ length: 24 }, (_, i) => {
    const black = [1, 3, 6, 8, 10].includes(i % 12);
    return h('button', { class: black ? 'bk' : 'wk', 'aria-label': noteName(60 + i), onclick: () => enter(oct * 12 + 12 + i) }, !black && i % 12 === 0 ? 'C' : '');
  }));

  // —— 顺序表、段落、乐器 ——
  const order = h('div', { class: 'order' });
  const orderBtns = () => [...order.querySelectorAll('button.seg-no')];
  const pats = h('span', { class: 'seg' }, Array.from({ length: PATTERNS }, (_, i) => h('button', { onclick: () => { pat = i; draw(); syncPreview(); } }, String(i + 1))));
  const num = (label: string, min: number, max: number, get: () => number, set: (v: number) => void, title = '') => {
    const i = h('input', { type: 'number', min: String(min), max: String(max), title, onfocus: snap, oninput: () => { const v = Math.round(+i.value); if (i.value !== '' && v >= min && v <= max) set(v); }, onchange: () => { i.value = String(get()); } });
    return { el: h('label', { class: 'num', title }, label, i), sync: () => { if (document.activeElement !== i) i.value = String(get()); } };
  };
  const tempo = num('每步帧数', 1, 30, () => M()[0], (v) => poke(0, v), '越小越快');
  const octave = num('八度', 1, 7, () => oct, (v) => { oct = v; });
  const insBtns = h('span', { class: 'seg' }, Array.from({ length: 8 }, (_, i) => h('button', { onclick: () => { ins = i; draw(); } }, String(i + 1))));
  const A = () => 0x80 + ins * 4;
  const insNums = [
    num('音量', 0, 15, () => M()[A()], (v) => poke(A(), v)),
    num('衰减', 0, 30, () => M()[A() + 1], (v) => poke(A() + 1, v), '每隔几帧音量减一，0 为不衰减'),
    num('占空比', 0, 3, () => M()[A() + 2], (v) => poke(A() + 2, v), '只影响方波：0 最细，2 最厚'),
    num('滑音', -128, 127, () => (M()[A() + 3] << 24) >> 24, (v) => poke(A() + 3, v & 255), '每帧频率变化，负数下滑'),
  ];
  const playSong = h('button', { onclick: () => (play && !play.only ? stop() : start(false)) });
  const playPat = h('button', { onclick: () => (play?.only ? stop() : start(true)) });
  const buttons = () => {
    playSong.textContent = play && !play.only ? '■ 停止' : songs() > 1 ? `▶ 播放曲 ${song}` : '▶ 播放全曲';
    playPat.textContent = play?.only ? '■ 停止' : '▶ 只播这段';
  };
  const length = () => Math.min(64, M()[1]);
  /** 顺序表第 i 项属于第几首：前面有几个「曲子结束」就往后数几首 */
  const songAt = (i: number) => M().subarray(2, 2 + i).reduce((n, v) => n + +(v >= SONG_STOP), 1);
  const songs = () => songAt(Math.max(0, length() - 1));
  /** 放完这一项之后做什么：接着放 → 循环 → 停止。末项本来就会循环 */
  const nextEnd = (v: number, last: boolean) => (v & 7) | (v & SONG_STOP ? 0 : v & SONG_LOOP || last ? SONG_STOP : SONG_LOOP);
  const orderItem = (i: number, len: number) => {
    const v = M()[2 + i], last = i === len - 1;
    const [mark, what] = v & SONG_STOP ? ['■', '停止'] : v & SONG_LOOP || last ? ['↻', '回到这首曲子的开头'] : ['›', '接着放下一段'];
    const head = songs() > 1 && (!i || M()[1 + i] >= SONG_STOP);
    return [
      head && h('b', { class: 'song' + (songAt(i) === song ? ' on' : '') }, `曲 ${songAt(i)}`),
      h('span', { class: 'seg' },
        h('button', { class: 'seg-no', title: '点击查看，右键换成当前段落', onclick: () => { pat = v & 7; song = songAt(i); draw(); }, oncontextmenu: (e: Event) => { e.preventDefault(); snap(); poke(2 + i, (v & ~7) | pat); draw(); } }, String((v & 7) + 1)),
        h('button', { class: 'seg-end', title: `放完之后：${what}。点击切换`, 'aria-label': `第 ${i + 1} 项放完之后：${what}`, onclick: () => { snap(); poke(2 + i, nextEnd(v, last)); draw(); } }, mark)),
    ];
  };
  const exportWav = () => {
    toast('正在合成声音…');
    // 让提示先显示出来，再开始计算
    setTimeout(() => {
      const pcm = renderSong(M(), song);
      download(`${fileName(app.cart)}${songs() > 1 ? `-曲${song}` : ''}.wav`, encodeWav(pcm) as BlobPart, 'audio/wav');
      toast(`已导出 ${(pcm.length / 44100).toFixed(1)} 秒的 WAV`);
    }, 30);
  };
  const append = (fresh: boolean) => {
    const len = length();
    if (len >= 64) return toast('顺序表最多 64 项');
    snap();
    if (fresh && len && M()[1 + len] < SONG_STOP) poke(1 + len, M()[1 + len] | SONG_LOOP);
    poke(2 + len, pat);
    poke(1, len + 1);
    song = songAt(len);
    draw();
  };
  const draw = () => {
    song = Math.min(song, songs());
    buttons();
    for (let r = 0; r < STEPS; r++) for (let c = 0; c < 4; c++) {
      const n = M()[off(r, c)];
      const el = cells[r][c];
      const s = noteName(n) + (n && n !== 255 ? ' ' + (M()[off(r, c) + 1] + 1) : '');
      if (el.textContent !== s) el.textContent = s;
      el.classList.toggle('empty', !n);
    }
    select();
    [...pats.children].forEach((b, i) => b.classList.toggle('on', i === pat));
    [...insBtns.children].forEach((b, i) => b.classList.toggle('on', i === ins));
    const len = length();
    order.replaceChildren(...Array.from({ length: len }, (_, i) => orderItem(i, len)).flat().filter((x) => x !== false),
      h('button', { title: '把当前段落加到末尾', onclick: () => append(false) }, '＋ 当前段'),
      h('button', { title: '从当前段落开始另一首曲子，例如过关或失败时的短乐句', onclick: () => append(true) }, '＋ 新曲子'),
      h('button', { title: '去掉最后一段', 'aria-label': '去掉最后一段', onclick: () => { if (len < 2) return; snap(); poke(1, len - 1); draw(); } }, '－'));
    [tempo, octave, ...insNums].forEach((x) => x.sync());
  };

  const el = h('section', { class: 'pane music', tabindex: '-1' },
    h('div', { class: 'row' }, playSong, playPat, tempo.el, undo.buttons(), h('button', { title: '把这首曲子存成声音文件；循环的曲子存一遍，首尾相接', onclick: () => exportWav() }, '导出 WAV'), h('button', { onclick: () => { snap(); for (let i = 0; i < 256; i++) poke(0x100 + pat * 256 + i, 0); draw(); } }, '清空这段')),
    h('div', { class: 'row' }, h('b', null, '曲目顺序'), order),
    h('div', { class: 'mus-body' },
      h('div', { class: 'mus-left' }, h('div', { class: 'row' }, h('b', null, '段落'), pats), grid),
      h('div', { class: 'mus-right' },
        h('b', null, '乐器'), insBtns, insNums.map((x) => x.el), h('hr'), octave.el, piano,
        h('p', { class: 'hint' }, '先点一格，再点琴键或敲键盘：Z 到 M 是低八度，Q 到 I 是高八度，S D G H J 等是黑键。Delete 清除，句号是停音，空格试听。'),
        h('p', { class: 'hint' }, '曲目顺序里，点段落旁的小符号切换放完之后做什么：› 接着放，↻ 循环，■ 停止。↻ 或 ■ 之后就是下一首。'),
        h('p', { class: 'hint' }, '程序里播放第 1 首：汇编把 1 写入 SONG，豆语用 音乐(1)；第 2 首就写 2，0 停止。程序自己的音效会和同一声道的音乐抢声音，给音效留一个空声道最好。'))));
  el.addEventListener('keydown', (e) => { if (!(e.target instanceof HTMLInputElement)) undo.key(e); });
  app.on('cart', () => { stop(); undo.clear(); pat = row = ch = ins = 0; song = 1; draw(); });
  app.on('run', () => { if (app.running) stop(); });
  app.on('show', () => { if (!el.offsetParent) stop(); });
  return el;
}
