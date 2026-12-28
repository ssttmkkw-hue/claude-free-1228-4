/**
 * TOFU-8 两遍式汇编器。
 * 第一遍：逐行解析，确定每条指令的长度和每个标签的地址。
 * 第二遍：代入符号的值，生成机器码。
 * 所有错误都带行号、列号和中文说明，一次汇编尽量报出全部错误。
 */
import { ALIASES, BY_MN, MNEMONICS, OPS, formText, type OpDef, type OpKind } from './isa';
import { HWV, MEM } from './hw';
import type { Chunk } from './machine';

export interface AsmIssue {
  line: number; // 从 1 开始
  col: number; // 从 0 开始
  len: number;
  msg: string;
}
export interface AsmSymbol {
  name: string;
  value: number;
  line: number;
  kind: 'label' | 'const' | 'var';
  /** 变量占几个字节 */
  size?: number;
  /** 按 16 位数显示（豆语的大变量；size 大于 2 时是大数组，先放全部低字节，再放全部高字节） */
  wide?: boolean;
}
export interface AsmResult {
  ok: boolean;
  errors: AsmIssue[];
  chunks: Chunk[];
  /** 生成的总字节数 */
  size: number;
  symbols: Map<string, AsmSymbol>;
  /** 行号 → 该行第一条指令的地址 */
  lineAddr: Map<number, number>;
  /** 指令地址 → 行号 */
  addrLine: Map<number, number>;
  macros: Map<string, Macro>;
}
export interface Macro {
  params: string[];
  /** 定义所在的行 */
  line: number;
  body: string[];
}

interface Tok {
  t: 'id' | 'num' | 'str' | 'op';
  s: string;
  v: number;
  col: number;
  end: number;
}

class AsmError extends Error {
  constructor(msg: string, public col: number, public len = 1) {
    super(msg);
  }
}

const FULLWIDTH: Record<string, string> = { '，': ',', '：': ':', '；': ';', '（': '(', '）': ')', '【': '[', '】': ']', '＋': '+', '－': '-', '＝': '=', '“': '"', '”': '"', '　': ' ' };
const ID = /[\p{L}_][\p{L}\p{N}_]*/uy;
const ESC: Record<string, number> = { n: 10, t: 9, '0': 0, '\\': 92, '"': 34, "'": 39 };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const push = (t: Tok['t'], s: string, v: number, col: number) => out.push({ t, s, v, col, end: i });
  while (i < src.length) {
    const col = i;
    const raw = src[i];
    const c = FULLWIDTH[raw] ?? raw; // 中文标点当作英文标点，省得来回切换输入法
    if (/\s/.test(c)) { i++; continue; }
    if (c === ';') break;
    if (c === '"') {
      let s = '';
      i++;
      for (;;) {
        if (i >= src.length) throw new AsmError('字符串缺少右引号', col, src.length - col);
        const d = src[i++];
        if (d === '"' || d === '”') break;
        if (d === '\\') {
          const e = ESC[src[i++]];
          if (e === undefined) throw new AsmError('无法识别的转义字符，可用 \\n \\t \\0 \\\\ \\"', i - 2, 2);
          s += String.fromCharCode(e);
        } else s += d;
      }
      push('str', s, 0, col);
      continue;
    }
    if (c === "'") {
      let v = src.charCodeAt(i + 1);
      let n = 1;
      if (src[i + 1] === '\\') { v = ESC[src[i + 2]] ?? NaN; n = 2; }
      if (src[i + 1 + n] !== "'" || Number.isNaN(v)) throw new AsmError("字符要写成 'A' 这样，单引号里只放一个字符", col, 2);
      i += n + 2;
      push('num', '', v, col);
      continue;
    }
    if (/[0-9]/.test(c) || (c === '$' && /[0-9a-f]/i.test(src[i + 1] ?? '')) || (c === '%' && /[01]/.test(src[i + 1] ?? '') && !endsValue(out))) {
      const m = /^(0x[0-9a-f_]+|\$[0-9a-f_]+|0b[01_]+|%[01_]+|[0-9][0-9_]*)/i.exec(src.slice(i));
      const text = m ? m[0] : c;
      i += text.length;
      if (/[\p{L}\p{N}]/u.test(src[i] ?? '')) throw new AsmError(`看不懂的数字「${src.slice(col).match(/^\S+/)![0]}」。标签不能以数字开头；十六进制写成 0x1F，二进制写成 0b1010`, col, i - col + 1);
      const t = text.replace(/_/g, '').toLowerCase();
      const v = t[0] === '$' ? parseInt(t.slice(1), 16) : t[0] === '%' ? parseInt(t.slice(1), 2) : Number(t);
      push('num', text, v, col);
      continue;
    }
    ID.lastIndex = i;
    const m = ID.exec(src);
    if (m) {
      i += m[0].length;
      push('id', m[0], 0, col);
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '<<' || two === '>>') { i += 2; push('op', two, 0, col); continue; }
    if ('+-*/%&|^~()[],:=.#$'.includes(c)) { i++; push('op', c, 0, col); continue; }
    throw new AsmError(`无法识别的字符「${raw}」`, col);
  }
  return out;
}
const endsValue = (o: Tok[]) => o.length > 0 && (o[o.length - 1].t !== 'op' || ')]$'.includes(o[o.length - 1].s));

type Expr = (ctx: Ctx) => number;
interface Ctx {
  /** 当前语句的地址，即 $ 的值 */
  here: number;
  lookup(name: string, tok: Tok): number;
}

interface Operand {
  kind: OpKind | 'expr';
  reg: number;
  reg2: number;
  ex: Expr | null;
  tok: Tok;
  end: number;
}

const regOf = (s: string): { k: 'R' | 'P'; n: number } | null => {
  const m = /^([RP])([0-7])$/i.exec(s);
  if (!m) return null;
  const k = m[1].toUpperCase() as 'R' | 'P';
  return k === 'P' && +m[2] > 3 ? null : { k, n: +m[2] };
};

/** 递归下降的表达式解析器 */
class Parser {
  i = 0;
  constructor(public toks: Tok[], private scope: string, public src: string) {}
  get cur(): Tok | undefined {
    return this.toks[this.i];
  }
  is(s: string) {
    const t = this.cur;
    return t?.t === 'op' && t.s === s;
  }
  eat(s: string) {
    if (!this.is(s)) return false;
    this.i++;
    return true;
  }
  fail(msg: string): never {
    const t = this.cur;
    throw new AsmError(msg, t?.col ?? this.src.length, t ? t.end - t.col : 1);
  }
  need(s: string, why: string) {
    if (!this.eat(s)) this.fail(why);
  }
  done() {
    if (this.cur) this.fail(`这里多出了「${this.cur.s || this.cur.v}」`);
  }

  static LEVELS = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
  expr(level = 0): Expr {
    if (level === Parser.LEVELS.length) return this.unary();
    let a = this.expr(level + 1);
    for (;;) {
      const t = this.cur;
      if (t?.t !== 'op' || !Parser.LEVELS[level].includes(t.s)) return a;
      const next = this.toks[this.i + 1];
      if (t.s === '+' && next?.t === 'id' && regOf(next.s)) return a; // [地址 + R] 交给外层处理
      this.i++;
      const b = this.expr(level + 1);
      const l = a;
      a = (c) => {
        const x = l(c), y = b(c);
        switch (t.s) {
          case '+': return x + y;
          case '-': return x - y;
          case '*': return x * y;
          case '/': case '%':
            if (!y) throw new AsmError('表达式里除以了 0', t.col);
            return t.s === '/' ? Math.trunc(x / y) : x % y;
          case '&': return x & y;
          case '|': return x | y;
          case '^': return x ^ y;
          case '<<': return x << y;
          default: return x >> y;
        }
      };
    }
  }
  private unary(): Expr {
    const t = this.cur;
    if (!t) this.fail('这里缺少一个数值');
    if (this.eat('-')) { const e = this.unary(); return (c) => -e(c); }
    if (this.eat('+')) return this.unary();
    if (this.eat('~')) { const e = this.unary(); return (c) => ~e(c); }
    if (this.eat('(')) {
      const e = this.expr();
      this.need(')', '缺少右括号 )');
      return e;
    }
    if (this.eat('$')) return (c) => c.here;
    if (t.t === 'num') { this.i++; return () => t.v; }
    if (t.t === 'str' && t.s.length === 1) { this.i++; return () => t.s.charCodeAt(0); }
    let name = '';
    if (this.eat('.')) {
      if (this.cur?.t !== 'id') this.fail('点号后面应当是局部标签的名字');
      name = this.scope + '.' + this.cur!.s;
      this.i++;
    } else if (t.t === 'id') {
      if (regOf(t.s)) this.fail(`寄存器 ${t.s} 不能出现在这里`);
      this.i++;
      const fn = t.s.toLowerCase();
      if ((fn === 'lo' || fn === 'hi') && this.eat('(')) {
        const e = this.expr();
        this.need(')', '缺少右括号 )');
        return fn === 'lo' ? (c) => e(c) & 255 : (c) => (e(c) >> 8) & 255;
      }
      name = t.s;
      if (this.is('.') && this.toks[this.i + 1]?.t === 'id') {
        name += '.' + this.toks[this.i + 1].s;
        this.i += 2;
      }
    } else this.fail(`这里需要一个数值，却看到了「${t.s}」`);
    const end = this.toks[this.i - 1].end;
    return (c) => c.lookup(name, { ...t, end });
  }

  operand(): Operand {
    const tok = this.cur ?? this.fail('逗号后面缺少操作数');
    const mk = (kind: Operand['kind'], reg = 0, ex: Expr | null = null, reg2 = 0): Operand => ({ kind, reg, reg2, ex, tok, end: this.toks[this.i - 1].end });
    this.eat('#'); // 兼容习惯写 #5 的人
    if (!this.eat('[')) {
      const r = tok.t === 'id' ? regOf(tok.s) : null;
      if (r) { this.i++; return mk(r.k, r.n); }
      return mk('expr', 0, this.expr());
    }
    const close = () => this.need(']', '缺少右方括号 ]');
    const first = this.cur?.t === 'id' ? regOf(this.cur.s) : null;
    if (first?.k === 'P') {
      this.i++;
      if (this.eat(']')) return mk('mP', first.n);
      this.need('+', '寄存器对后面只能是 ] 或 +');
      if (this.eat(']')) return mk('mPi', first.n);
      const r = this.cur?.t === 'id' ? regOf(this.cur.s) : null;
      if (r) this.fail(`[P+R] 不受支持；可以先用 ADD ${tok.s === '[' ? 'P' + first.n : 'P'}, ${this.cur!.s} 算出地址`);
      const e = this.expr();
      close();
      return mk('mPo', first.n, e);
    }
    if (first) {
      this.i++;
      if (this.is(']')) this.fail(`8 位寄存器装不下 16 位地址，请用寄存器对，例如 [P0]，或 [地址+R${first.n}]`);
      this.need('+', '应写成 [地址+R] 的形式');
      const e = this.expr();
      close();
      return mk('mAR', first.n, e);
    }
    const e = this.expr();
    if (this.eat('+')) {
      const r = this.cur?.t === 'id' ? regOf(this.cur.s) : null;
      if (r?.k !== 'R') this.fail('这里只能加 8 位寄存器 R0–R7');
      this.i++;
      close();
      return mk('mAR', r!.n, e);
    }
    close();
    return mk('mA', 0, e);
  }
}

/** 编辑距离，用来猜「你是不是想写……」 */
function distance(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // 相邻两个字母打反了，只算一处错误
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}
export function suggest(word: string, options: Iterable<string>) {
  let best = '';
  let bd = word.length > 3 ? 3 : 2;
  for (const o of options) {
    const d = distance(word.toLowerCase(), o.toLowerCase());
    if (d < bd) { bd = d; best = o; }
  }
  return best ? `，你是不是想写「${best}」？` : '';
}

const DIRECTIVES = ['macro', 'endm', 'org', 'byte', 'word', 'fill', 'pix', 'var', 'code', 'data', 'equ'];
const DIR_ALIAS: Record<string, string> = { db: 'byte', text: 'byte', dw: 'word', space: 'fill' };

interface Item {
  line: number;
  addr: number;
  emit(ctx: Ctx): number[];
  size: number;
  /** 来自哪一次宏展开，用于报错 */
  from: Use | null;
}
/** 宏的一次使用：调用处的位置，以及正在展开的行 */
interface Use { col: number; len: number; name: string; line: number }
/** 宏里再用宏，最多这么多层 */
const MACRO_DEPTH = 16;

export function assemble(source: string): AsmResult {
  const errors: AsmIssue[] = [];
  const symbols = new Map<string, AsmSymbol>();
  const consts = new Map<string, { ex: Expr; here: number; line: number; busy: boolean; val?: number }>();
  const lineAddr = new Map<number, number>();
  const addrLine = new Map<number, number>();
  const items: Item[] = [];
  const lines = source.split(/\r?\n/);
  const pcs = { code: MEM.CODE as number, data: MEM.DATA as number };
  let seg: 'code' | 'data' = 'code';
  let varPtr: number = MEM.RAM;
  let scope = '';
  let lineNo = 0;
  const macros = new Map<string, Macro>();
  let use: Use | null = null;
  let nest = 0, uses = 0;

  const report = (e: unknown, line = lineNo, from = use) => {
    if (!(e instanceof AsmError)) throw e;
    if (from) return void errors.push({ line, col: from.col, len: from.len, msg: `宏「${from.name}」展开到第 ${from.line} 行时出错：${e.message}` });
    errors.push({ line, col: e.col, len: Math.max(1, e.len), msg: e.message });
  };

  const ctxAt = (here: number): Ctx => ({
    here,
    lookup(name, tok) {
      const len = tok.end - tok.col;
      const c = consts.get(name);
      if (c) {
        if (c.val !== undefined) return c.val;
        if (c.busy) throw new AsmError(`常量「${name}」的定义绕了一圈又用到了自己`, tok.col, len);
        c.busy = true;
        try {
          return (c.val = c.ex(ctxAt(c.here)));
        } finally {
          c.busy = false;
        }
      }
      const s = symbols.get(name);
      if (s) return s.value;
      if (name in HWV) return HWV[name];
      const known = [...symbols.keys(), ...consts.keys(), ...Object.keys(HWV)];
      throw new AsmError(`找不到「${name}」这个标签或常量${suggest(name, known)}`, tok.col, len);
    },
  });

  const define = (name: string, value: number, kind: AsmSymbol['kind'], tok: Tok) => {
    const len = tok.end - tok.col;
    if (regOf(name)) throw new AsmError(`「${name}」是寄存器的名字，不能用作标签`, tok.col, len);
    if (BY_MN.has(name.toUpperCase()) || ALIASES[name.toUpperCase()]) throw new AsmError(`「${name}」是指令的名字，不能用作标签`, tok.col, len);
    if (name in HWV) throw new AsmError(`「${name}」是内置的硬件名字，请换一个`, tok.col, len);
    const old = symbols.get(name);
    if (old) throw new AsmError(`「${name}」重复定义，第 ${old.line} 行已经有了`, tok.col, len);
    symbols.set(name, { name, value, line: lineNo, kind });
  };
  const defConst = (name: string, tok: Tok, ex: Expr) => {
    define(name, 0, 'const', tok);
    consts.set(name, { ex, here: pcs[seg], line: lineNo, busy: false });
  };

  const fit = (v: number, bits: 8 | 16, col: number, len: number) => {
    const max = bits === 8 ? 255 : 65535;
    const min = bits === 8 ? -128 : -32768;
    if (v < min || v > max) throw new AsmError(`数值 ${v} 超出 ${bits} 位能表示的范围（${min} 到 ${max}）${bits === 8 ? '；大数请用寄存器对 P0–P3，或用 lo()/hi() 拆开' : ''}`, col, len);
    return v & max;
  };

  const add = (size: number, emit: Item['emit'], col = 0) => {
    const addr = pcs[seg];
    if (addr + size > 65536) throw new AsmError('超出了 64KB 内存的末尾', col);
    items.push({ line: lineNo, addr, size, emit, from: use });
    pcs[seg] += size;
    return addr;
  };

  /** 立即求值：.org 等指令影响后续地址，因此只能用前面已经定义的符号 */
  const now = (e: Expr, what: string) => {
    try {
      return e(ctxAt(pcs[seg]));
    } catch (x) {
      if (x instanceof AsmError) x.message += `（${what} 的参数只能使用前面已经定义过的名字）`;
      throw x;
    }
  };

  const parseLine = (src: string) => {
    const toks = tokenize(src);
    const p = new Parser(toks, scope, src);
    // 标签（一行可以有多个）
    for (;;) {
      const local = p.is('.') && toks[p.i + 1]?.t === 'id' && toks[p.i + 2]?.s === ':' && toks[p.i + 2]?.t === 'op';
      const t = toks[p.i + (local ? 1 : 0)];
      const colon = toks[p.i + (local ? 2 : 1)];
      if (t?.t !== 'id' || colon?.t !== 'op' || colon.s !== ':') break;
      if (local && !scope) throw new AsmError('局部标签（以点开头）必须写在某个普通标签之后', t.col - 1, t.end - t.col + 1);
      p.i += local ? 3 : 2;
      if (!local) scope = t.s;
      define(local ? scope + '.' + t.s : t.s, pcs[seg], 'label', t);
    }
    if (!p.cur) return;
    // 重新建立解析器，使局部标签使用最新的作用域
    const q = new Parser(toks, scope, src);
    q.i = p.i;
    if (q.is('.')) return directive(q);
    const t = q.cur!;
    if (t.t !== 'id') q.fail(`一行的开头应该是标签、指令或伪指令，而不是「${t.s || t.v}」`);
    // 常量：名字 = 表达式
    if (toks[q.i + 1]?.t === 'op' && toks[q.i + 1].s === '=') {
      q.i += 2;
      const e = q.expr();
      q.done();
      defConst(t.s, t, e);
      return;
    }
    instruction(q);
  };

  const instruction = (q: Parser) => {
    const t = q.cur!;
    q.i++;
    const up = t.s.toUpperCase();
    const mn = ALIASES[up] ?? up;
    const forms = BY_MN.get(mn);
    if (!forms) {
      const mac = macros.get(t.s);
      if (mac) return expand(mac, t, q);
      const next = q.cur;
      const tip = suggest(t.s, macros.keys()) || (!next && !/^[a-z]+$/i.test(t.s) ? '；如果它是标签，后面要加冒号' : suggest(up, [...MNEMONICS, ...Object.keys(ALIASES)]));
      throw new AsmError(`没有「${t.s}」这条指令${tip}`, t.col, t.end - t.col);
    }
    const ops: Operand[] = [];
    if (q.cur) {
      do ops.push(q.operand()); while (q.eat(','));
      if (q.cur) q.fail('操作数之间要用逗号隔开');
    }
    const match = (d: OpDef) => d.ops.length === ops.length && d.ops.every((k, i) => (ops[i].kind === 'expr' ? k === 'i8' || k === 'i16' : k === ops[i].kind));
    const d = forms.find(match);
    if (!d) {
      const all = forms.map(formText).join('　');
      const first = ops[0]?.tok ?? t;
      const why = ops.length !== forms[0].ops.length && forms.every((f) => f.ops.length !== ops.length) ? `${mn} 需要 ${forms[0].ops.length} 个操作数，这里写了 ${ops.length} 个` : `${mn} 不支持这样的操作数`;
      throw new AsmError(`${why}。可用写法：${all}`, first.col, (ops.at(-1)?.end ?? t.end) - first.col);
    }
    const addr = add(d.size, (ctx) => {
      const regs: number[] = [];
      const b8: number[] = [];
      const b16: number[] = [];
      d.ops.forEach((k, i) => {
        const o = ops[i];
        if (k !== 'i8' && k !== 'i16' && k !== 'mA') regs.push(o.reg);
        if (!o.ex) return;
        const v = o.ex(ctx);
        const len = o.end - o.tok.col;
        if (k === 'i8') b8.push(fit(v, 8, o.tok.col, len));
        else if (k === 'mPo') {
          if (v < 0 || v > 255) throw new AsmError(`偏移 ${v} 必须在 0 到 255 之间`, o.tok.col, len);
          b8.push(v);
        } else {
          const w = fit(v, 16, o.tok.col, len);
          b16.push(w & 255, w >> 8);
        }
      });
      return [d.code, ...(regs.length ? [((regs[0] << 4) | (regs[1] ?? 0)) & 255] : []), ...b8, ...b16];
    }, t.col);
    if (!lineAddr.has(lineNo)) lineAddr.set(lineNo, addr);
    addrLine.set(addr, lineNo);
  };

  /** 把宏的正文代入参数，当作写在这里的代码来汇编 */
  const expand = (mac: Macro, t: Tok, q: Parser) => {
    const args: string[] = [];
    if (q.cur) {
      // 参数按逗号切开原文；括号里的逗号不算
      let from = q.cur.col, level = 0;
      for (const k of q.toks.slice(q.i)) {
        if (k.t !== 'op') continue;
        if ('(['.includes(k.s)) level++;
        else if (')]'.includes(k.s)) level--;
        else if (k.s === ',' && !level) { args.push(q.src.slice(from, k.col)); from = k.end; }
      }
      args.push(q.src.slice(from, q.toks.at(-1)!.end));
    }
    const { params } = mac;
    if (args.length !== params.length) throw new AsmError(`宏「${t.s}」需要 ${params.length} 个参数${params.length ? `（${params.join('，')}）` : ''}，这里给了 ${args.length} 个`, t.col, t.end - t.col);
    const empty = args.findIndex((a) => !a.trim());
    if (empty >= 0) throw new AsmError(`宏「${t.s}」的参数「${params[empty]}」是空的`, t.col, t.end - t.col);
    if (nest >= MACRO_DEPTH) throw new AsmError(`宏「${t.s}」一层套一层，超过了 ${MACRO_DEPTH} 层；宏不能用到自己`, t.col, t.end - t.col);
    // 参数里的局部标签属于调用处，展开后作用域变了，先写成全名
    const outer = scope;
    const full = args.map((a) => {
      const s = rewrite(a.trim(), (w, local) => (local ? outer + w : w));
      // 算式加上括号，代入「x * 2」时才不会改变先后顺序；带寄存器或方括号的是寻址方式，不能加
      const ks = tokenize(s);
      return ks.length > 1 && !ks.some((k) => k.s === '[' || (k.t === 'id' && regOf(k.s))) ? `(${s})` : s;
    });
    const saved = use;
    nest++;
    scope = `_宏${++uses}`; // 宏里的局部标签每次展开各不相同
    try {
      mac.body.forEach((line, k) => {
        use = { ...(saved ?? { col: t.col, len: t.end - t.col, name: t.s }), line: mac.line + 1 + k };
        try {
          parseLine(rewrite(line, (w, local) => {
            const n = local ? -1 : params.indexOf(w);
            return n < 0 ? w : full[n];
          }));
        } catch (e) {
          report(e);
        }
      });
    } finally {
      use = saved;
      scope = outer;
      nest--;
    }
  };

  const directive = (q: Parser) => {
    const dot = q.cur!;
    q.i++;
    const t = q.cur;
    if (t?.t !== 'id') q.fail('点号后面应当是伪指令的名字，例如 .byte');
    q.i++;
    const raw = t!.s.toLowerCase();
    const name = DIR_ALIAS[raw] ?? raw;
    const len = t!.end - dot.col;
    switch (name) {
      case 'code': case 'data':
        q.done();
        seg = name;
        return;
      case 'org': {
        const v = now(q.expr(), '.org');
        q.done();
        if (v < 0 || v > 65535) throw new AsmError(`地址 ${v} 超出了 64KB 内存`, dot.col, len);
        pcs[seg] = v;
        return;
      }
      case 'equ': {
        const n = q.cur;
        if (n?.t !== 'id') q.fail('.equ 后面应当是常量名');
        q.i++;
        q.eat(',');
        const e = q.expr();
        q.done();
        defConst(n!.s, n!, e);
        return;
      }
      case 'var': {
        const n = q.cur;
        if (n?.t !== 'id') q.fail('.var 后面应当是变量名');
        q.i++;
        let size = 1;
        if (q.eat(',')) size = now(q.expr(), '.var');
        q.done();
        if (size < 1 || varPtr + size > 0xff00) throw new AsmError(`变量「${n!.s}」放不下：自由内存从 0xD000 到 0xFEFF`, n!.col, n!.end - n!.col);
        define(n!.s, varPtr, 'var', n!);
        symbols.get(n!.s)!.size = size;
        varPtr += size;
        return;
      }
      case 'fill': {
        const n = now(q.expr(), '.fill');
        const v = q.eat(',') ? q.expr() : () => 0;
        q.done();
        if (n < 0 || n > 65536) throw new AsmError(`填充数量 ${n} 不合理`, dot.col, len);
        add(n, (c) => new Array(n).fill(fit(v(c), 8, dot.col, len)), dot.col);
        return;
      }
      case 'byte': case 'word': {
        const parts: { ex?: Expr; s?: string; tok: Tok; end: number }[] = [];
        let size = 0;
        const w = name === 'word' ? 2 : 1;
        do {
          const tok = q.cur ?? q.fail(`.${raw} 后面缺少数据`);
          if (tok.t === 'str' && w === 1) {
            q.i++;
            for (const ch of tok.s) if (ch.charCodeAt(0) > 255) throw new AsmError(`字库里没有「${ch}」，字符串只能用英文、数字和符号`, tok.col, tok.end - tok.col);
            parts.push({ s: tok.s, tok, end: tok.end });
            size += tok.s.length;
          } else {
            const ex = q.expr();
            parts.push({ ex, tok, end: toksEnd(q) });
            size += w;
          }
        } while (q.eat(','));
        q.done();
        add(size, (c) => parts.flatMap((x) => {
          if (x.s !== undefined) return [...x.s].map((ch) => ch.charCodeAt(0));
          const v = fit(x.ex!(c), w === 2 ? 16 : 8, x.tok.col, x.end - x.tok.col);
          return w === 2 ? [v & 255, v >> 8] : [v];
        }), dot.col);
        return;
      }
      case 'pix': {
        const out: number[] = [];
        do {
          const s = q.cur;
          if (s?.t !== 'str') q.fail('.pix 后面应当是带引号的像素串，例如 .pix "..1111.."');
          q.i++;
          const px = s!.s.replace(/ /g, '');
          const bad = /[^0-9a-f.]/i.exec(px);
          if (bad) throw new AsmError(`像素「${bad[0]}」无效：用 0–9、A–F 表示颜色，点表示透明`, s!.col, s!.end - s!.col);
          if (px.length % 2) throw new AsmError(`像素个数必须是偶数（两个像素占一字节），这里有 ${px.length} 个`, s!.col, s!.end - s!.col);
          for (let i = 0; i < px.length; i += 2) out.push(parseInt(px.slice(i, i + 2).replace(/\./g, '0'), 16));
        } while (q.eat(','));
        q.done();
        add(out.length, () => out, dot.col);
        return;
      }
    }
    throw new AsmError(`没有「.${t!.s}」这条伪指令${suggest(raw, DIRECTIVES)}`, dot.col, len);
  };

  // —— 收集宏：可以先使用后定义 ——
  let open: Macro | null = null;
  const plain = lines.map((src, i) => {
    const m = /^\s*\.(macro|endm)(?![\p{L}\p{N}_])/iu.exec(src);
    if (!m) {
      if (!open) return src;
      open.body.push(src);
      return '';
    }
    lineNo = i + 1;
    const col = src.indexOf('.'), len = m[1].length + 1;
    try {
      const end = m[1].toLowerCase() === 'endm';
      if (end) {
        if (!open) throw new AsmError('.endm 前面没有配对的 .macro', col, len);
        open = null;
        return '';
      }
      if (open) throw new AsmError(`宏里不能再定义宏；第 ${open.line} 行的 .macro 还没有用 .endm 结束`, col, len);
      open = { params: [], line: lineNo, body: [] }; // 即使名字有错也先记下，免得正文跟着报错
      const [name, ...rest] = tokenize(src).slice(2);
      if (name?.t !== 'id') throw new AsmError('.macro 后面应当是宏的名字，例如 .macro 画点 x, y', col, len);
      const nl = name.end - name.col;
      if (regOf(name.s) || BY_MN.has(name.s.toUpperCase()) || ALIASES[name.s.toUpperCase()]) throw new AsmError(`「${name.s}」是指令或寄存器的名字，不能用作宏`, name.col, nl);
      const old = macros.get(name.s);
      if (old) throw new AsmError(`宏「${name.s}」重复定义，第 ${old.line} 行已经有了`, name.col, nl);
      rest.forEach((t, k) => {
        if (k % 2 ? t.s !== ',' || t.t !== 'op' || k === rest.length - 1 : t.t !== 'id') throw new AsmError('宏的参数应当是用逗号隔开的名字', t.col, t.end - t.col);
        if (k % 2) return;
        if (regOf(t.s) || open!.params.includes(t.s)) throw new AsmError(`「${t.s}」不能用作参数名：${regOf(t.s) ? '它是寄存器' : '前面已经有了'}`, t.col, t.end - t.col);
        open!.params.push(t.s);
      });
      macros.set(name.s, open);
    } catch (e) {
      report(e);
    }
    return '';
  });
  if (open) { lineNo = (open as Macro).line; report(new AsmError('这个 .macro 没有找到配对的 .endm', 0, 6)); }
  lineNo = 0;

  // —— 第一遍 ——
  for (const src of plain) {
    lineNo++;
    try {
      parseLine(src);
    } catch (e) {
      report(e);
    }
  }
  // 常量统一求值，供调试器显示
  for (const [name, c] of consts) {
    try {
      const v = ctxAt(c.here).lookup(name, { t: 'id', s: name, v: 0, col: 0, end: name.length });
      symbols.get(name)!.value = v;
    } catch (e) {
      report(e, c.line);
    }
  }

  // —— 第二遍 ——
  const chunks: Chunk[] = [];
  const owner = new Int32Array(65536);
  let size = 0;
  for (const it of items) {
    try {
      const bytes = it.emit(ctxAt(it.addr));
      if (it.addr < MEM.IO + 256 && it.addr + it.size > MEM.IO) throw new AsmError('数据不能直接放进硬件寄存器区（0xC600–0xC6FF），请在程序里用 ST 写入', 0);
      for (let i = 0; i < bytes.length; i++) {
        const o = owner[it.addr + i];
        if (o) throw new AsmError(`地址 0x${(it.addr + i).toString(16).toUpperCase()} 与第 ${o} 行生成的内容重叠，请检查 .org 或 .data 的位置`, 0);
        owner[it.addr + i] = it.line;
      }
      size += bytes.length;
      const last = chunks.at(-1);
      if (last && last.addr + last.data.length === it.addr) {
        const d = new Uint8Array(last.data.length + bytes.length);
        d.set(last.data);
        d.set(bytes, last.data.length);
        last.data = d;
      } else if (bytes.length) chunks.push({ addr: it.addr, data: Uint8Array.from(bytes) });
    } catch (e) {
      report(e, it.line, it.from);
    }
  }
  errors.sort((a, b) => a.line - b.line || a.col - b.col);
  // 同一处的同一条错误只报一次（常量会被求值多次）
  const uniq = errors.filter((e, i) => i === 0 || e.line !== errors[i - 1].line || e.msg !== errors[i - 1].msg);
  return { ok: uniq.length === 0, errors: uniq, chunks, size, symbols, lineAddr, addrLine, macros };
}
/** 逐个替换代码中的名字，跳过字符串和注释。local 表示以点开头，此时传入的名字带着点 */
function rewrite(src: string, f: (word: string, local: boolean) => string) {
  return src.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'|[;；].*|[\p{L}\p{N}_]+\.[\p{L}_][\p{L}\p{N}_]*|\.?[\p{L}_$\d][\p{L}\p{N}_]*/gu, (w) => (/^\.?[\p{L}_][\p{L}\p{N}_]*$/u.test(w) ? f(w, w[0] === '.') : w));
}
const toksEnd = (q: Parser) => q.toks[q.i - 1].end;

/** 反汇编一条指令 */
export function disasm(read: (a: number) => number, pc: number, name?: (addr: number) => string | undefined) {
  const d = OPS[read(pc)];
  if (!d) return { text: `.byte 0x${h2(read(pc))}`, size: 1, bytes: [read(pc)], valid: false };
  const bytes = Array.from({ length: d.size }, (_, i) => read((pc + i) & 0xffff));
  let k = 1;
  const hasRegs = d.ops.some((o) => o !== 'i8' && o !== 'i16' && o !== 'mA');
  const rb = hasRegs ? bytes[k++] : 0;
  let nth = 0;
  const reg = () => (nth++ ? rb & 15 : rb >> 4);
  const w16 = () => {
    const v = bytes[k] | (bytes[k + 1] << 8);
    k += 2;
    return name?.(v) ?? '0x' + v.toString(16).toUpperCase().padStart(4, '0');
  };
  const parts = d.ops.map((o) => {
    switch (o) {
      case 'R': return 'R' + (reg() & 7);
      case 'P': return 'P' + (reg() & 3);
      case 'i8': return String(bytes[k++]);
      case 'i16': return w16();
      case 'mA': return `[${w16()}]`;
      case 'mP': return `[P${reg() & 3}]`;
      case 'mPo': return `[P${reg() & 3}+${bytes[k++]}]`;
      case 'mPi': return `[P${reg() & 3}+]`;
      case 'mAR': { const r = reg() & 7; return `[${w16()}+R${r}]`; }
    }
  });
  return { text: (d.mn + ' ' + parts.join(', ')).trim(), size: d.size, bytes, valid: true };
}
const h2 = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
