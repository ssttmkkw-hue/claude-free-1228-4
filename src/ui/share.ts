/** 分享：PNG 卡带、单文件网页、截图 */
import { decodeFile, encodeCart, encodeShelf, type Cart, type Shelved } from '../core/cart';
import { encodeGif } from '../core/gif';
import { Machine } from '../core/machine';
import { hide, pixelsNeeded, reveal } from '../core/stego';
import { app } from './app';
import { download, esc, h, toast } from './dom';

export const fileName = (c: Cart) => c.name.replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名卡带';

export const exportShelf = (list: Shelved[]) => download(`豆腐机备份-${new Date().toLocaleDateString('sv')}.tofu`, encodeShelf(list));
export const exportCart = (c: Cart) => download(`${fileName(c)}.tofu`, encodeCart(c));

async function pipe(data: Uint8Array, t: CompressionStream | DecompressionStream) {
  const s = new Blob([data as BlobPart]).stream().pipeThrough(t as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(s as ReadableStream).arrayBuffer());
}

/** 当前画面，放大 scale 倍 */
function screenCanvas(scale: number) {
  const a = h('canvas', { width: 128, height: 128 });
  a.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(app.machine.screen), 128, 128), 0, 0);
  const b = h('canvas', { width: 128 * scale, height: 128 * scale });
  const c = b.getContext('2d')!;
  c.imageSmoothingEnabled = false;
  c.drawImage(a, 0, 0, b.width, b.height);
  return b;
}
export const saveCanvas = (cv: HTMLCanvasElement, name: string) => cv.toBlob((b) => b && download(name, b, 'image/png'), 'image/png');

export const exportShot = () => saveCanvas(screenCanvas(4), `${fileName(app.cart)}-截图.png`);

/** 从时间倒流的记录里取出最近几秒，重演一遍录成动图；每 3 帧取 1 帧，即每秒 20 张 */
export function exportGif(seconds = 5) {
  const { history, machine } = app;
  // 倒流到过去时，录的是眼前这一刻之前的画面
  const to = Math.min(history.end, machine.frame);
  const from = Math.max(history.start, to - seconds * 60);
  if (!app.started || to - from < 3) return toast('先运行一会儿，再导出动图');
  toast('正在生成动图…');
  // 让提示先显示出来，再开始计算
  setTimeout(() => {
    const frames: Uint8ClampedArray[] = [];
    const m = new Machine();
    history.play(m, from, to, (f) => { if ((to - f) % 3 === 0) frames.push(m.screen.slice()); });
    download(`${fileName(app.cart)}.gif`, encodeGif(frames, 128, 128, 5, 3) as BlobPart, 'image/gif');
    toast(`已导出 ${(frames.length / 20).toFixed(1)} 秒动图`);
  }, 30);
}

export async function exportPng(cart: Cart) {
  const data = await pipe(new TextEncoder().encode(encodeCart(cart)), new CompressionStream('deflate-raw'));
  const W = 320;
  const H = Math.max(400, Math.ceil(pixelsNeeded(data.length) / W));
  const cv = h('canvas', { width: W, height: H });
  const c = cv.getContext('2d', { willReadFrequently: true })!;
  // 一盒豆腐：外盒、画面、标签
  c.fillStyle = '#c9b48c'; c.fillRect(0, 0, W, H);
  c.fillStyle = '#fffaf0'; c.fillRect(8, 8, W - 16, H - 30);
  c.fillStyle = '#2a2224'; c.fillRect(24, 24, 272, 272);
  c.drawImage(screenCanvas(2), 32, 32);
  c.fillStyle = '#b8341f'; c.fillRect(24, 312, 6, 44);
  c.fillStyle = '#2b2320';
  c.font = '700 22px "Songti SC","Noto Serif CJK SC",SimSun,serif';
  c.fillText(cart.name, 40, 333, 250);
  c.font = '12px system-ui,"PingFang SC","Microsoft YaHei",sans-serif';
  c.fillStyle = '#6d5c4e';
  c.fillText('豆腐机 TOFU-8 卡带，把图片拖进豆腐机即可游玩', 40, 354, 250);
  const img = c.getImageData(0, 0, W, H);
  hide(img.data, data);
  c.putImageData(img, 0, 0);
  saveCanvas(cv, `${fileName(cart)}.png`);
}

/** 读取卡带文件、图片卡带、单文件网页或整架备份 */
export async function readCarts(f: File): Promise<Shelved[]> {
  if (f.size > 3e7) throw new Error('文件太大，不像是卡带');
  if (!/\.png$/i.test(f.name) && f.type !== 'image/png') {
    const text = await f.text();
    if (!/\.html?$/i.test(f.name)) return decodeFile(text);
    // 导出的单文件网页里带着完整卡带，可以拆开继续改
    const m = /<script>window\.TOFU_CART = (".*")<\/script>/.exec(text);
    if (!m) throw new Error('这个网页不是豆腐机导出的游戏');
    return decodeFile(JSON.parse(m[1]) as string);
  }
  const bmp = await createImageBitmap(f, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).catch(() => { throw new Error('图片无法读取'); });
  const cv = h('canvas', { width: bmp.width, height: bmp.height });
  const c = cv.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(bmp, 0, 0);
  const data = reveal(c.getImageData(0, 0, bmp.width, bmp.height).data);
  return decodeFile(new TextDecoder().decode(await pipe(data, new DecompressionStream('deflate-raw'))));
}

/** 导出单个网页：复用当前页面自己的脚本和样式，只是换成「播放器」模式 */
export function exportHtml(cart: Cart) {
  if (!app.compile()) return toast('代码有错误，修好后才能导出网页', true);
  const js = document.getElementById('tofu-app')?.textContent;
  const css = document.getElementById('tofu-css')?.textContent;
  if (!js || !css) return toast('开发模式下不能导出网页，请使用构建后的 dist/index.html', true);
  const json = JSON.stringify(encodeCart(cart)).replace(/</g, '\\u003c');
  download(`${fileName(cart)}.html`, `<!doctype html>
<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(cart.name)}</title>
<style id="tofu-css">${css}</style></head><body class="player"><div id="app"></div>
<script>window.TOFU_CART = ${json}</script>
<script id="tofu-app">${js}</script></body></html>`, 'text/html');
}
