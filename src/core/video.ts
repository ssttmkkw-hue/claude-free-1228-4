/** 显示芯片：把显存中的数据逐行合成为像素，并提供硬件绘图命令。只操作传入的内存数组。 */
import { MEM, W, H } from './hw';
import { glyph } from './font';

const V = { MODE: 0xc605, SX: 0xc606, SY: 0xc607 };
const line = new Uint8Array(W);

/** 图案 tile 在 (px,py) 处的颜色编号 */
export function tilePixel(mem: Uint8Array, tile: number, px: number, py: number) {
  const b = mem[MEM.TILES + tile * 32 + py * 4 + (px >> 1)];
  return px & 1 ? b & 15 : b >> 4;
}

/** 渲染第 y 行到 RGBA 输出缓冲 */
export function renderLine(mem: Uint8Array, y: number, out: Uint8ClampedArray | Uint8Array) {
  const mode = mem[V.MODE];
  if (mode & 1) {
    let a = MEM.SCREEN + y * 64;
    for (let x = 0; x < W; x += 2) {
      const b = mem[a++];
      line[x] = b >> 4;
      line[x + 1] = b & 15;
    }
  } else line.fill(0);
  if (mode & 4) drawSprites(mem, y, 8);
  if (mode & 2) {
    const wy = (y + mem[V.SY]) & 255;
    const row = MEM.MAP + (wy >> 3) * 32;
    const sx = mem[V.SX];
    for (let x = 0; x < W; x++) {
      const wx = (x + sx) & 255;
      const c = tilePixel(mem, mem[row + (wx >> 3)], wx & 7, wy & 7);
      if (c) line[x] = c;
    }
  }
  if (mode & 4) drawSprites(mem, y, 0);
  let o = y * W * 4;
  for (let x = 0; x < W; x++) {
    const p = MEM.PALETTE + line[x] * 3;
    out[o++] = mem[p];
    out[o++] = mem[p + 1];
    out[o++] = mem[p + 2];
    out[o++] = 255;
  }
}

/** 编号小的精灵盖在编号大的上面，所以倒着画 */
function drawSprites(mem: Uint8Array, y: number, back: number) {
  for (let i = 63; i >= 0; i--) {
    const a = MEM.SPRITES + i * 4;
    const at = mem[a + 3];
    if (!(at & 1) || (at & 8) !== back) continue;
    const size = at & 16 ? 16 : 8;
    let dy = (y - mem[a + 1]) & 255;
    if (dy >= size) continue;
    if (at & 4) dy = size - 1 - dy;
    for (let k = 0; k < size; k++) {
      const x = (mem[a] + k) & 255;
      if (x >= W) continue;
      const dx = at & 2 ? size - 1 - k : k;
      const t = (mem[a + 2] + (dx >> 3) + (dy >> 3) * 16) & 255;
      const c = tilePixel(mem, t, dx & 7, dy & 7);
      if (c) line[x] = c;
    }
  }
}

/** 往位图写一个像素；坐标按 8 位绕回，落在屏幕外则忽略 */
export function plot(mem: Uint8Array, x: number, y: number, c: number) {
  x &= 255;
  y &= 255;
  if (x >= W || y >= H) return;
  const a = MEM.SCREEN + y * 64 + (x >> 1);
  mem[a] = x & 1 ? (mem[a] & 0xf0) | c : (mem[a] & 0x0f) | (c << 4);
}
export function getPixel(mem: Uint8Array, x: number, y: number) {
  if (x >= W || y >= H) return 0;
  const b = mem[MEM.SCREEN + y * 64 + (x >> 1)];
  return x & 1 ? b & 15 : b >> 4;
}

/** 执行绘图命令，返回 CPU 需要等待的周期数 */
export function gpuCommand(mem: Uint8Array, cmd: number): number {
  const R = 0xc610;
  const x = mem[R], y = mem[R + 1], w = mem[R + 2], h = mem[R + 3];
  const c = mem[R + 4] & 15;
  switch (cmd) {
    case 1:
      mem.fill(c * 17, MEM.SCREEN, MEM.SCREEN + 8192);
      return 512;
    case 2:
      plot(mem, x, y, c);
      return 2;
    case 3: {
      const dx = Math.abs(w - x), dy = -Math.abs(h - y);
      const ix = x < w ? 1 : -1, iy = y < h ? 1 : -1;
      let e = dx + dy, px = x, py = y;
      for (;;) {
        plot(mem, px, py, c);
        if (px === w && py === h) break;
        const e2 = e * 2;
        if (e2 >= dy) { e += dy; px += ix; }
        if (e2 <= dx) { e += dx; py += iy; }
      }
      return 4 + Math.max(dx, -dy);
    }
    case 4:
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) plot(mem, x + i, y + j, c);
      return 4 + ((w * h) >> 3);
    case 5:
      if (!w || !h) return 4;
      for (let i = 0; i < w; i++) { plot(mem, x + i, y, c); plot(mem, x + i, y + h - 1, c); }
      for (let j = 0; j < h; j++) { plot(mem, x, y + j, c); plot(mem, x + w - 1, y + j, c); }
      return 4 + ((w + h) >> 1);
    case 6: case 7: {
      const span = (yy: number, a: number) => {
        if (cmd === 7) for (let i = -a; i <= a; i++) plot(mem, x + i, y + yy, c);
        else { plot(mem, x - a, y + yy, c); plot(mem, x + a, y + yy, c); }
      };
      let a = w, b = 0, e = 1 - w;
      while (a >= b) {
        span(b, a); span(-b, a); span(a, b); span(-a, b);
        b++;
        if (e < 0) e += 2 * b + 1;
        else { a--; e += 2 * (b - a) + 1; }
      }
      return 4 + (cmd === 7 ? (w * w) >> 2 : w * 4);
    }
    case 8: {
      const t = mem[R + 6];
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        const p = tilePixel(mem, t, i, j);
        if (p) plot(mem, x + i, y + j, p);
      }
      return 16;
    }
    case 9:
      mem[R + 4] = getPixel(mem, x, y);
      return 2;
  }
  return 0;
}

/** 在 (GX,GY) 输出一个小字符，并推进光标 */
export function putChar(mem: Uint8Array, ch: number): number {
  if (ch === 10) {
    mem[0xc610] = 0;
    mem[0xc611] += 6;
    return 2;
  }
  const g = glyph(ch);
  for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) if ((g[j] >> (2 - i)) & 1) plot(mem, mem[0xc610] + i, mem[0xc611] + j, mem[0xc614] & 15);
  mem[0xc610] += 4;
  return 8;
}
