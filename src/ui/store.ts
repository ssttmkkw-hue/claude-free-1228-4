/** 浏览器本地存储：卡带架与自动保存 */
import { decodeCart, encodeCart, type Cart } from '../core/cart';

const PRE = 'tofu8:cart:';
const CURRENT = 'tofu8:current';

export interface Slot {
  id: string;
  name: string;
  lang: Cart['lang'];
  time: number;
}

const safe = <T>(f: () => T, d: T): T => {
  try {
    return f();
  } catch {
    return d;
  }
};

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** 保存成功返回 true；隐私模式或空间不足时返回 false */
export function saveSlot(id: string, cart: Cart): boolean {
  return safe(() => {
    localStorage.setItem(PRE + id, JSON.stringify({ time: Date.now(), name: cart.name, lang: cart.lang, data: encodeCart(cart) }));
    localStorage.setItem(CURRENT, id);
    return true;
  }, false);
}
export function loadSlot(id: string): Cart | null {
  return safe(() => decodeCart(JSON.parse(localStorage.getItem(PRE + id)!).data), null);
}
export function listSlots(): Slot[] {
  return safe(() => {
    const out: Slot[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (!k.startsWith(PRE)) continue;
      const v = safe(() => JSON.parse(localStorage.getItem(k)!), null);
      if (v) out.push({ id: k.slice(PRE.length), name: v.name, lang: v.lang, time: v.time });
    }
    return out.sort((a, b) => b.time - a.time);
  }, []);
}
export const deleteSlot = (id: string) => safe(() => localStorage.removeItem(PRE + id), undefined);
export const currentSlot = () => safe(() => localStorage.getItem(CURRENT), null);
export const setCurrent = (id: string | null) => safe(() => (id ? localStorage.setItem(CURRENT, id) : localStorage.removeItem(CURRENT)), undefined);
export const getPref = (k: string, d: string) => safe(() => localStorage.getItem('tofu8:pref:' + k), null) ?? d;
export const setPref = (k: string, v: string) => safe(() => localStorage.setItem('tofu8:pref:' + k, v), undefined);
