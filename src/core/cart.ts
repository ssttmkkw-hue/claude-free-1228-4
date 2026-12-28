/** 卡带：源代码、图案、地图和音乐的集合，以及它的文件格式。 */
import { SAVE_SIZE } from './hw';
import type { Rom, Chunk } from './machine';

export interface Cart {
  name: string;
  author: string;
  /** asm：TOFU-8 汇编；dou：豆语 */
  lang: 'asm' | 'dou';
  source: string;
  tiles: Uint8Array; // 8192
  map: Uint8Array; // 1024
  music: Uint8Array; // 2304
}

export function defaultMusic() {
  const m = new Uint8Array(2304);
  m[0] = 8; // 每步 8 帧
  m[1] = 1; // 曲目只有一段
  // 四个默认乐器：拨弦、长音、贝斯、鼓
  m.set([12, 3, 1, 0, 9, 0, 2, 0, 13, 5, 2, 0, 13, 1, 0, 0], 0x80);
  return m;
}

export const newCart = (p: Partial<Cart> = {}): Cart => ({
  name: '未命名卡带', author: '', lang: 'asm', source: '', tiles: new Uint8Array(8192), map: new Uint8Array(1024), music: defaultMusic(), ...p,
});

export const toRom = (c: Cart, chunks: Chunk[], save?: Uint8Array): Rom => ({ chunks, tiles: c.tiles, map: c.map, music: c.music, save });

const b64 = (u: Uint8Array) => {
  let n = u.length;
  while (n && !u[n - 1]) n--; // 末尾的 0 不必保存
  let s = '';
  for (let i = 0; i < n; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
};
const unb64 = (s: unknown, size: number) => {
  const out = new Uint8Array(size);
  if (typeof s === 'string') {
    const b = atob(s);
    for (let i = 0; i < b.length && i < size; i++) out[i] = b.charCodeAt(i);
  }
  return out;
};

const plain = (c: Cart) => ({ format: 'tofu8-cart', version: 1, name: c.name, author: c.author, lang: c.lang, source: c.source, tiles: b64(c.tiles), map: b64(c.map), music: b64(c.music) });
export const encodeCart = (c: Cart): string => JSON.stringify(plain(c), null, 1);

/** 备份里的卡带：另外带着玩家的存档。从备份读出的卡带总有 save 这一项，没有存档时为 undefined */
export type Shelved = Cart & { save?: Uint8Array };
/** 把整个卡带架打包成一个备份文件 */
export const encodeShelf = (list: Shelved[]): string => JSON.stringify({ format: 'tofu8-shelf', version: 1, carts: list.map((c) => ({ ...plain(c), save: c.save && b64(c.save) })) }, null, 1);

/** 读取单张卡带或整架备份 */
export function decodeFile(text: string): Shelved[] {
  const j = parse(text);
  if (j.format !== 'tofu8-shelf') return [toCart(j)];
  if (typeof j.version !== 'number' || j.version > 1) throw new Error('这个备份来自更新版本的豆腐机，当前版本读不了');
  if (!Array.isArray(j.carts) || !j.carts.length) throw new Error('备份文件里没有卡带');
  return j.carts.map((c, i) => {
    try {
      const { save } = (c ?? {}) as { save?: unknown };
      return { ...toCart(c), save: typeof save === 'string' ? unb64(save, SAVE_SIZE) : undefined };
    } catch (e) {
      throw new Error(`备份中的第 ${i + 1} 张卡带有问题：${(e as Error).message}`);
    }
  });
}

function parse(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    throw new Error('这不是有效的卡带文件（内容不是 JSON）');
  }
}
export const decodeCart = (text: string): Cart => toCart(parse(text));

function toCart(j: Record<string, unknown>): Cart {
  if (!j || j.format !== 'tofu8-cart') throw new Error('这不是 TOFU-8 卡带文件');
  if (typeof j.version !== 'number' || j.version > 1) throw new Error('这个卡带来自更新版本的豆腐机，当前版本读不了');
  if (typeof j.source !== 'string') throw new Error('卡带里没有源代码，文件可能损坏了');
  try {
    return newCart({
      name: String(j.name || '未命名卡带').slice(0, 40), author: String(j.author ?? '').slice(0, 40), lang: j.lang === 'dou' ? 'dou' : 'asm', source: j.source,
      tiles: unb64(j.tiles, 8192), map: unb64(j.map, 1024), music: j.music ? unb64(j.music, 2304) : defaultMusic(),
    });
  } catch {
    throw new Error('卡带中的图案数据损坏了');
  }
}

/** 用字符画定义图案，供示例使用：{ 编号: ['..11..', …] }，宽高可为 8 或 16 */
export function paintTiles(art: Record<number, string[]>): Uint8Array {
  const t = new Uint8Array(8192);
  for (const [k, rows] of Object.entries(art)) {
    rows.forEach((row, y) => [...row].forEach((ch, x) => {
      const c = ch === '.' ? 0 : parseInt(ch, 16);
      const n = +k + (x >> 3) + (y >> 3) * 16;
      t[n * 32 + (y & 7) * 4 + ((x & 7) >> 1)] |= x & 1 ? c : c << 4;
    }));
  }
  return t;
}
