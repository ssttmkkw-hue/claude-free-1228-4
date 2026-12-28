import { describe, expect, it } from 'vitest';
import { build, run } from './helpers';
import { defaultMusic, decodeCart, decodeFile, encodeCart, encodeShelf, newCart } from '../src/core/cart';
import { DEFAULT_PALETTE } from '../src/core/hw';
import { getPixel } from '../src/core/video';
import { SONG_LOOP, SONG_STOP, Synth, noteFreq } from '../src/core/apu';
import { Machine } from '../src/core/machine';

const rgb = (m: { screen: Uint8ClampedArray }, x: number, y: number) => [...m.screen.slice((y * 128 + x) * 4, (y * 128 + x) * 4 + 3)];
const pal = (c: number) => [...DEFAULT_PALETTE.slice(c * 3, c * 3 + 3)];
const st = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `MOV R0, ${v}\nST [${k}], R0`).join('\n');

describe('显示', () => {
  it('显存一字节两像素，高位在左', () => {
    const m = run(st({ SCREEN: 0x47 }));
    m.runFrame();
    expect(rgb(m, 0, 0)).toEqual(pal(4));
    expect(rgb(m, 1, 0)).toEqual(pal(7));
  });
  it('绘图命令', () => {
    const m = run(st({ GCOL: 3, GCMD: 1, GX: 10, GY: 10, GW: 4, GH: 4 }) + '\n' + st({ GCOL: 5, GCMD: 4 }) + '\n' + st({ GX: 0, GY: 127, GW: 127, GH: 0, GCOL: 6, GCMD: 3 }));
    const p = (x: number, y: number) => getPixel(m.mem, x, y);
    expect([p(9, 10), p(10, 10), p(13, 13), p(14, 13)]).toEqual([3, 5, 5, 3]);
    expect([p(0, 127), p(127, 0), p(64, 63)]).toEqual([6, 6, 6]);
  });
  it('精灵：透明、翻转、层次、边缘绕回', () => {
    const art = '\n HLT\n.org TILES+32\n.pix "4......."';
    const spr = (i: number, x: number, y: number, a: string) => `MOV R0,${x}\nST [SPRITES+${i * 4}],R0\nMOV R0,${y}\nST [SPRITES+${i * 4 + 1}],R0\nMOV R0,1\nST [SPRITES+${i * 4 + 2}],R0\nMOV R0,${a}\nST [SPRITES+${i * 4 + 3}],R0\n`;
    const { m } = build(spr(0, 5, 5, 'SPR_ON') + spr(1, 20, 5, 'SPR_ON|SPR_FLIPX') + spr(2, 249, 9, 'SPR_ON|SPR_FLIPX') + spr(3, 50, 50, 'SPR_FLIPX') + art);
    m.runFrame();
    expect(rgb(m, 5, 5)).toEqual(pal(4));
    expect(rgb(m, 6, 5)).toEqual(pal(0));
    expect(rgb(m, 27, 5)).toEqual(pal(4));
    expect(rgb(m, 0, 9)).toEqual(pal(4));
    expect(rgb(m, 57, 50)).toEqual(pal(0));
  });
  it('图块层与滚动', () => {
    const { m } = build(st({ VIDEO: 2, 'MAP+1': 1, SCROLLX: 6 }) + '\nHLT\n.org TILES+32\n.pix "4......."');
    m.runFrame();
    expect(rgb(m, 2, 0)).toEqual(pal(4));
    expect(rgb(m, 8, 0)).toEqual(pal(0));
  });
  it('文字与换行', () => {
    const m = run(st({ GCOL: 1, GX: 0, GY: 0, PUTC: 73 }) + '\nLD R1,[GX]\n' + st({ PUTC: 10 }) + '\nLD R2,[GY]');
    expect(m.cpu.r[1]).toBe(4);
    expect(m.cpu.r[2]).toBe(6);
    expect(getPixel(m.mem, 0, 0)).toBe(1);
  });
});

describe('输入与只读寄存器', () => {
  it('PADNEW 只在按下的那一帧有值', () => {
    const { m } = build('环: WAIT\nLD R0,[PADNEW]\nADD R1,R0\nJMP 环');
    for (let i = 0; i < 5; i++) { m.setInput(i > 1 ? 1 : 0, 0); m.runFrame(); }
    expect(m.cpu.r[1]).toBe(1);
  });
  it('不能改写手柄寄存器', () => expect(run('MOV R0, 5\nST [PAD], R0\nLD R1, [PAD]').cpu.r[1]).toBe(0));
});

describe('声音', () => {
  it('NOTE 换算频率，DECAY 逐渐衰减到 0', () => {
    const { m } = build(st({ 'CH0+VOL': 3, 'CH0+DECAY': 2, 'CH0+NOTE': 69 }) + '\nHLT');
    m.runFrame();
    expect(m.sound().slice(0, 3)).toEqual([440, 3, 2]);
    for (let i = 0; i < 6; i++) m.runFrame();
    expect(m.sound()[1]).toBe(0);
  });
  it('多首曲子：各自循环，只放一遍的会停下', () => {
    // 三首：段 0→1 循环；段 2 只放一遍；段 3 循环（末项不用标记）
    const music = defaultMusic();
    music[0] = 1; music[1] = 4;
    music.set([0, 1 | SONG_LOOP, 2 | SONG_STOP, 3], 2);
    for (let p = 0; p < 4; p++) music[0x100 + p * 256] = 60 + p;
    music[0x84 - 4 + 1] = 0; // 乐器一不衰减，停止时应当被关掉
    const play = (n: number, frames: number) => {
      const m = new Machine();
      m.load({ chunks: [], music });
      m.write(0xc640, n);
      const heard: number[] = [];
      for (let i = 0; i < frames; i++) { m.runFrame(); if (i % 32 === 0) heard.push(m.sound()[1] ? m.mem[0xc620] : 0); }
      return [...heard, m.mem[0xc640]];
    };
    expect(play(1, 160)).toEqual([60, 61, 60, 61, 60, 1]);
    expect(play(2, 96)).toEqual([62, 0, 0, 0]);
    expect(play(3, 96)).toEqual([63, 63, 63, 3]);
    expect(play(9, 64)).toEqual([60, 61, 9]); // 没有第 9 首，放第一首
  });
  it('音符表', () => expect([noteFreq(60), noteFreq(72), noteFreq(0)]).toEqual([262, 523, 0]));
  it('合成器输出频率正确的波形', () => {
    const s = new Synth(48000);
    s.set([440, 15, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const o = new Float32Array(48000);
    s.fill(o);
    let cross = 0;
    for (let i = 1; i < o.length; i++) if (o[i - 1] < 0 && o[i] >= 0) cross++;
    expect(Math.abs(cross - 440)).toBeLessThan(3);
    expect(Math.max(...o)).toBeLessThan(1);
  });
});

describe('调试与存档', () => {
  it('断点停下，继续后能再次停下', () => {
    const { m, r } = build('环: INC R0\nJMP 环');
    m.breakpoints.add(r.lineAddr.get(1)!);
    expect(m.runFrame()).toBe('break');
    m.resume();
    expect(m.runFrame()).toBe('break');
    expect(m.cpu.r[0]).toBe(1);
  });
  it('写入监视', () => {
    const { m } = build('MOV R0,1\nST [RAM+5],R0\nMOV R0,2\nHLT');
    m.watch.add(0xd005);
    expect(m.runFrame()).toBe('watch');
    expect(m.cpu.r[0]).toBe(1);
  });
  it('快照恢复后结果与直接运行一致', () => {
    const { m } = build('环: WAIT\nRND R0\nST [GX],R0\nRND R0\nST [GY],R0\nST [GCOL],R0\nMOV R0,2\nST [GCMD],R0\nJMP 环');
    for (let i = 0; i < 10; i++) m.runFrame();
    const s = m.save();
    for (let i = 0; i < 10; i++) m.runFrame();
    const h = m.hash();
    m.restore(s);
    for (let i = 0; i < 10; i++) m.runFrame();
    expect(m.hash()).toBe(h);
  });
  it('卡带编码解码往返', () => {
    const c = newCart({ name: '豆', source: 'HLT' });
    c.tiles[33] = 200;
    c.map[5] = 7;
    expect(decodeCart(encodeCart(c))).toEqual(c);
    expect(() => decodeCart('{}')).toThrow(/不是 TOFU-8/);
    expect(() => decodeCart('xx')).toThrow(/JSON/);
    expect(() => decodeCart('null')).toThrow(/不是 TOFU-8/);
  });
  it('整架备份往返，坏卡带指出是第几张', () => {
    const list = [newCart({ name: '甲', source: 'HLT' }), newCart({ name: '乙', lang: 'dou', source: '停机' })];
    expect(decodeFile(encodeShelf(list))).toEqual(list);
    const save = new Uint8Array(64).fill(9, 3, 7);
    const back = decodeFile(encodeShelf([{ ...list[0], save }, list[1]]));
    expect([back[0].save, back[1].save]).toEqual([save, undefined]);
    expect('save' in back[1]).toBe(true);
    expect('save' in decodeFile(encodeCart(list[0]))[0]).toBe(false);
    expect(decodeFile(encodeCart(list[0]))).toEqual([list[0]]);
    expect(() => decodeFile('{"format":"tofu8-shelf","version":1,"carts":[]}')).toThrow(/没有卡带/);
    expect(() => decodeFile(encodeShelf(list).replace('"source": "停机"', '"x": 1'))).toThrow(/第 2 张/);
  });
  it('存档区：开机装入，重启保留，快照能倒回', () => {
    const { m, r } = build('LD R0,[SAVERAM]\nINC R0\nST [SAVERAM],R0\nHLT');
    const s = m.save();
    m.runFrame();
    expect(m.saveRam()[0]).toBe(1);
    const ram = m.saveRam();
    m.restore(s);
    expect(m.saveRam()[0]).toBe(0);
    m.load({ chunks: r.chunks, save: ram });
    m.runFrame();
    expect(m.saveRam()[0]).toBe(2);
    expect(m.saveRam().length).toBe(64);
    m.load({ chunks: r.chunks });
    expect(m.saveRam()[0]).toBe(0);
  });
});
