/** 应用状态：当前卡带、整机、运行循环。界面各部分通过事件与它协作。 */
import { compileCart, type BuildResult } from '../core/build';
import { newCart, toRom, type Cart } from '../core/cart';
import { Machine, type StopReason } from '../core/machine';
import { H, MEM, SAVE_SIZE } from '../core/hw';
import { renderLine } from '../core/video';
import { hex } from '../core/cpu';
import { History } from '../core/history';
import { breakAddrs, stepLine, stepOver, type StepResult } from '../core/stepper';
import { Speaker } from './audio';
import { toast } from './dom';
import { getPref, loadSave, newId, saveSlot, setCurrent, slotTime, storeSave } from './store';

export type Ev = 'cart' | 'edit' | 'build' | 'run' | 'frame' | 'stop' | 'saved' | 'show';

class App {
  cart: Cart = newCart();
  /** 在卡带架中的编号；null 表示刚打开的示例，修改后才会另存一份 */
  slot: string | null = null;
  machine = new Machine();
  build: BuildResult = compileCart(this.cart);
  /** 机器里正在跑的那一版（可能比编辑器里的旧） */
  loaded: BuildResult = this.build;
  running = false;
  started = false;
  /** 导出的单文件网页：只玩不改，不能碰工作室的「上次打开」 */
  standalone = false;
  speaker = new Speaker(getPref('mute', '0') === '1');
  history = new History(30);
  /** 已写进浏览器的存档区内容 */
  private saved = '';
  pad = 0;
  key = 0;
  fps = 0;
  /** 由编辑器提供：返回断点所在行 */
  breakLines: () => number[] = () => [];
  private inputFrame = -1;
  private listeners = new Map<Ev, Set<() => void>>();
  private buildTimer = 0;
  private saveTimer = 0;
  private dirty = false;
  /** 这个标签页最后一次读写卡带架上这张卡带时，它的保存时间 */
  private stamp: number | null = null;

  on(ev: Ev, f: () => void) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev)!.add(f);
  }
  emit(ev: Ev) {
    this.listeners.get(ev)?.forEach((f) => f());
  }

  // —— 卡带 ——
  /** 用户选择留在原来的卡带时返回 false */
  open(cart: Cart, slot: string | null): boolean {
    if (!this.flushSave() && !confirm(`「${this.cart.name}」的修改没能保存。仍然打开另一张卡带吗？选「取消」可以先导出它。`)) return false;
    this.dirty = false;
    this.flushRam();
    this.machine.watch.clear(); // 监视的地址属于上一张卡带
    this.cart = { ...cart, tiles: cart.tiles.slice(), map: cart.map.slice(), music: cart.music.slice() };
    this.slot = slot;
    this.stamp = slot ? slotTime(slot) : null;
    if (!this.standalone) setCurrent(slot);
    this.started = false; // 先关机，界面才不会继续显示上一张卡带的变量
    this.stop();
    this.emit('cart');
    this.compile();
    this.machine.load({ chunks: [] });
    this.history.clear();
    this.emit('frame');
    return true;
  }

  /** 任何修改都要调用：安排自动保存；源代码变化时重新编译检查错误 */
  touch(source = false) {
    if (!this.slot) this.fork(); // 示例被修改后另存一份
    this.dirty = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.flushSave(), 500);
    if (source) {
      clearTimeout(this.buildTimer);
      this.buildTimer = window.setTimeout(() => this.compile(), 250);
    }
    this.emit('edit');
  }
  /** 换一个新编号，游戏记录也跟着带过去 */
  private fork() {
    const ram = this.started ? this.machine.saveRam() : loadSave(this.saveKey);
    this.slot = newId();
    this.stamp = null;
    if (ram) storeSave(this.saveKey, ram);
  }
  /** 把没存的修改写进浏览器；写不进去返回 false，下次会再试 */
  flushSave(): boolean {
    clearTimeout(this.saveTimer);
    if (!this.dirty) return true;
    // 同一张卡带在别的标签页里改过：两边都留下，谁也不盖掉谁
    const theirs = this.slot && slotTime(this.slot);
    if (theirs && theirs !== this.stamp) {
      this.fork();
      this.cart.name = this.cart.name.slice(0, 35) + '（另存）';
      toast('这张卡带在另一个标签页里改过，这里的修改已另存为一张新卡带');
    }
    this.dirty = this.slot !== null && !saveSlot(this.slot, this.cart);
    if (this.slot && !this.dirty) this.stamp = slotTime(this.slot);
    if (this.dirty) toast('自动保存失败：浏览器本地空间不足或被禁用，请导出卡带备份', true);
    this.emit('saved');
    return !this.dirty;
  }
  /** boot 为真表示马上要重新开机。没开机时，调试器也跟着显示最新的编译结果 */
  compile(boot = false) {
    clearTimeout(this.buildTimer);
    this.build = compileCart(this.cart);
    if (!this.started || (boot && this.build.ok)) this.loaded = this.build;
    this.emit('build');
    return this.build.ok;
  }

  // —— 游戏存档 ——
  /** 没有收进卡带架的（示例、单文件网页）用名字区分 */
  private get saveKey() {
    return this.slot ?? `${this.standalone ? 'play' : 'name'}:${this.cart.author}/${this.cart.name}`;
  }
  /** 存档区有变化就写进浏览器 */
  flushRam() {
    if (!this.started) return;
    const d = this.machine.saveRam();
    if (d.join() === this.saved) return;
    this.saved = d.join();
    storeSave(this.saveKey, d);
  }
  clearRam() {
    this.machine.mem.fill(0, MEM.SAVE, MEM.SAVE + SAVE_SIZE);
    this.history.mark();
    this.saved = '';
    storeSave(this.saveKey, new Uint8Array(SAVE_SIZE));
    this.emit('frame');
  }

  /** 实时修改卡带素材，并同步到正在运行的机器 */
  poke(area: 'tiles' | 'map' | 'music', offset: number, value: number) {
    if (this.cart[area][offset] === value) return;
    this.cart[area][offset] = value;
    this.machine.mem[{ tiles: MEM.TILES, map: MEM.MAP, music: MEM.MUSIC }[area] + offset] = value;
    this.history.mark();
    this.touch();
  }
  /** 暂停时也让画面反映最新内存 */
  redraw() {
    if (!this.running) for (let y = 0; y < H; y++) renderLine(this.machine.mem, y, this.machine.screen);
    this.emit('frame');
  }

  // —— 运行控制 ——
  boot(): boolean {
    if (!this.compile(true)) {
      const e = this.build.errors[0];
      toast(`第 ${e.line} 行有错误：${e.msg}`, true);
      return false;
    }
    this.flushRam();
    this.machine.load(toRom(this.cart, this.build.chunks, loadSave(this.saveKey)));
    this.saved = this.machine.saveRam().join();
    this.inputFrame = -1;
    this.history.clear();
    this.started = true;
    this.syncBreakpoints();
    return true;
  }
  run() {
    void this.speaker.start();
    if (this.boot()) this.setRunning(true);
  }
  resume() {
    if (!this.started) return this.run();
    if (this.machine.cpu.halted) {
      toast('程序已经停机，点「运行」重新开始');
      return;
    }
    void this.speaker.start();
    this.machine.resume();
    this.setRunning(true);
  }
  stop() {
    this.setRunning(false);
  }
  toggle() {
    if (this.running) this.stop();
    else this.resume();
  }
  private setRunning(r: boolean) {
    this.running = r;
    if (!r) {
      this.speaker.silence();
      this.flushRam();
    }
    this.emit('run');
    if (!r) this.emit('stop');
  }
  syncBreakpoints() {
    this.machine.breakpoints = breakAddrs(this.breakLines(), this.loaded.lineAddr);
  }

  private feedInput() {
    if (this.inputFrame === this.machine.frame) return;
    this.inputFrame = this.machine.frame;
    this.history.record(this.machine, this.pad, this.key);
    this.machine.setInput(this.pad, this.key);
  }
  /** 执行一条指令 */
  step() {
    if (!this.started && !this.boot()) return;
    if (this.running) this.stop();
    this.feedInput();
    this.machine.stepInstruction();
    this.after();
  }
  /** 豆语：执行到下一行源代码 */
  stepLine() {
    this.walk((m, feed) => stepLine(m, this.loaded, feed));
  }
  /** 越过子程序调用：汇编越过一条 CALL，豆语越过一整行 */
  stepOver() {
    this.walk((m, feed) => (this.cart.lang === 'dou' ? stepLine(m, this.loaded, feed, true) : stepOver(m, feed)));
  }
  private walk(go: (m: Machine, feed: () => void) => StepResult) {
    if (!this.started && !this.boot()) return;
    if (this.running) this.stop();
    if (go(this.machine, () => this.feedInput()) === 'limit') toast('走了很久还没到下一处，可能是个不会返回的循环，先停在这里');
    this.after();
  }
  /** 运行一整帧后停下 */
  stepFrame() {
    if (!this.started && !this.boot()) return;
    if (this.running) this.stop();
    this.machine.resume();
    this.feedInput();
    this.explain(this.machine.runFrame());
    this.after();
  }
  /** 时间倒流：回到某一帧的开头 */
  seek(frame: number) {
    if (!this.started) return;
    if (this.running) this.stop();
    const h = this.history;
    const fed = h.seek(this.machine, Math.max(h.start, Math.min(h.end, frame)));
    if (fed !== null) this.inputFrame = fed;
    this.after();
  }
  /** 时间倒流：退回一条指令 */
  stepBack() {
    if (!this.started) return;
    if (this.running) this.stop();
    const fed = this.history.stepBack(this.machine);
    if (fed === null) return toast('已经退到记录的起点了');
    this.inputFrame = fed;
    this.after();
  }
  private after() {
    if (this.machine.cpu.fault) toast(this.machine.cpu.fault, true);
    this.emit('frame');
    this.emit('stop');
  }

  private explain(why: StopReason) {
    const m = this.machine;
    if (why === 'break') toast(`停在断点：第 ${this.loaded.addrLine.get(m.cpu.pc) ?? '?'} 行`);
    if (why === 'brk') toast('遇到 BRK 指令，已暂停');
    if (why === 'watch') toast(`地址 0x${hex(m.watchHit, 4)} 被写入，已暂停`);
    if (why === 'fault') toast(m.cpu.fault, true);
  }

  private last = 0;
  private acc = 0;
  private count = 0;
  private countAt = 0;
  loop = (now: number) => {
    requestAnimationFrame(this.loop);
    const dt = Math.min(100, now - this.last);
    this.last = now;
    if (now - this.countAt >= 1000) {
      this.fps = Math.round((this.count * 1000) / (now - this.countAt));
      this.count = 0;
      this.countAt = now;
      if (this.running) this.flushRam();
    }
    if (!this.running) {
      this.acc = 0;
      return;
    }
    // 屏幕刷新率接近 60Hz 时每次恰好跑一帧，避免抖动
    this.acc = Math.abs(dt - 1000 / 60) < 1.5 ? 1 : this.acc + dt * 0.06;
    let ran = false;
    while (this.acc >= 0.999 && this.running) {
      this.acc -= 1;
      this.feedInput();
      const why = this.machine.runFrame();
      ran = true;
      if (why !== 'frame') {
        this.explain(why);
        this.setRunning(false);
        break;
      }
      this.count++;
      this.speaker.play(this.machine.sound());
    }
    if (ran) this.emit('frame');
  };
}

export const app = new App();
