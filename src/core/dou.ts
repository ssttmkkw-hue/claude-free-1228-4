/**
 * 豆语编译器：把中文小语言翻译成 TOFU-8 汇编。
 * 流程：词法 → 语法树 → 常量折叠 → 生成汇编文本（附行号对照表）。
 * 设计取舍：变量静态分配，因此不支持递归，换来的是生成的汇编短小、直白，初学者能读懂。
 * 平时按 8 位算；只有式子里出现「大变量」或「大数组」、或结果要存进大变量时，整个式子才改用 16 位。
 */
import { suggest, type AsmIssue } from './asm';
import { HWV } from './hw';

export interface DouResult {
  asm: string;
  errors: AsmIssue[];
  /** 汇编第 i 行（从 1 开始）对应的豆语行号，0 表示由编译器生成 */
  map: number[];
  /** 汇编变量名 → 豆语里的名字 */
  names: Map<string, string>;
  /** 每个数占两个字节的汇编变量名 */
  wide: Set<string>;
}

interface Pos { line: number; col: number; len: number }
type Tok = Pos & { t: 'id' | 'num' | 'str' | 'op' | 'nl' | 'end'; s: string; v: number };

class DouError extends Error {
  constructor(msg: string, public pos: Pos) {
    super(msg);
  }
}

/** 去掉原型，否则 'constructor' in 表 会误判为真 */
const dict = <T>(o: Record<string, T>): Record<string, T> => Object.assign(Object.create(null), o);

export const DOU_KEYWORDS = dict<string>({
  变量: '声明变量，例如：变量 x = 60, y。值的范围是 0–255，超出会绕回。函数里声明的变量只在函数内有效。',
  大变量: '能装下 0–65535 的变量，占两个字节，适合分数和精细的坐标。例如：大变量 分数 = 0。式子里只要有大变量，整个式子都按 16 位计算。',
  常量: '给数字起名字，编译时就算好。例如：常量 速度 = 2',
  数组: '一排变量，例如：数组 星X[48]，用 星X[3] 访问，编号从 0 开始，最多 256 个。可以直接给初值：数组 血[] = 3, 3, 5',
  大数组: '每格能装 0–65535 的数组，最多 256 格。例如：大数组 球X[8]，用 球X[i] 访问。适合一群东西的精细坐标和速度，也可以给初值。',
  数据: '只读的一串数或文字，例如：数据 高度表 = 3, 5, 8，也可以是 "TEXT"。',
  函数: '把一段程序包起来反复使用。例如：函数 加倍(n) { 返回 n * 2 }。不支持递归。',
  返回: '结束函数，可以带回一个值。',
  如果: '条件成立才执行。例如：如果 x > 100 { x = 0 } 否则 { x += 1 }',
  否则: '「如果」不成立时执行，后面可以再接「如果」。',
  循环: '一直重复，直到「跳出」。游戏主循环就用它。',
  当: '条件成立就一直重复。例如：当 x < 100 { x += 1 }',
  重复: '重复固定次数。例如：重复 8 次 { … }',
  次: '与「重复」搭配。',
  从: '计数循环，包含两端。例如：从 i = 0 到 7 { … }',
  到: '与「从」搭配。',
  每次: '与「从」搭配，指定每轮变化多少，可以倒着数。例如：从 i = 10 到 0 每次 -2 { … }',
  跳出: '立刻离开最近的循环。',
  继续: '跳过本轮剩余部分，进入下一轮。',
  等待: '等到下一帧。主循环里放一个，速度就稳定在每秒 60 轮。',
  停机: '停止运行，画面保持不变。',
  且: '两个条件都成立。',
  或: '任一条件成立。',
  非: '把条件反过来。',
});

/** 后来才加的词不设为保留字：旧卡带里可能已经拿它们当名字了，用户自己的定义优先 */
const reserved = (n: string) => n in DOU_KEYWORDS && n !== '每次';
const SOFT = new Set(['相撞', '较大', '较小', '相差']);
const builtin = (n: string) => n in DOU_BUILTINS && !SOFT.has(n);

interface Builtin { args: string[]; doc: string; value?: boolean }
export const DOU_BUILTINS = dict<Builtin>({
  清屏: { args: ['颜色'], doc: '用一种颜色填满位图画面' },
  画点: { args: ['x', 'y', '颜色'], doc: '点亮一个像素' },
  取点: { args: ['x', 'y'], doc: '读取一个像素的颜色', value: true },
  画线: { args: ['x1', 'y1', 'x2', 'y2', '颜色'], doc: '画一条直线' },
  方块: { args: ['x', 'y', '宽', '高', '颜色'], doc: '实心矩形' },
  方框: { args: ['x', 'y', '宽', '高', '颜色'], doc: '空心矩形' },
  圆: { args: ['x', 'y', '半径', '颜色'], doc: '实心圆' },
  圆圈: { args: ['x', 'y', '半径', '颜色'], doc: '空心圆' },
  盖章: { args: ['图案', 'x', 'y'], doc: '把 8×8 图案盖到位图上' },
  写字: { args: ['x', 'y', '文字', '颜色'], doc: '写一行字（英文、数字、符号）。文字可以是 "…" 或「数据」的名字' },
  写数: { args: ['x', 'y', '数', '颜色'], doc: '把数字写成十进制，大变量也可以' },
  精灵: { args: ['编号', 'x', 'y', '图案', '属性'], doc: '设置第几号精灵的位置、图案和属性；属性 1 显示，0 隐藏，3 左右翻转' },
  图层: { args: ['开关'], doc: '1 位图 + 2 图块 + 4 精灵，相加即可' },
  滚动: { args: ['x', 'y'], doc: '滚动图块层' },
  铺图: { args: ['列', '行', '图案'], doc: '修改 32×32 图块地图的一格' },
  看图: { args: ['列', '行'], doc: '读取地图一格的图案编号', value: true },
  颜色: { args: ['编号', '红', '绿', '蓝'], doc: '重新定义一种颜色' },
  按住: { args: ['键'], doc: '键是否正按着：上 下 左 右 A键 B键 开始键 选择键', value: true },
  刚按: { args: ['键'], doc: '键是否在这一帧刚按下', value: true },
  随机: { args: ['上限'], doc: '得到 0 到 上限−1 之间的随机数', value: true },
  音符: { args: ['声道', '音高', '音量', '衰减'], doc: '发声。声道 0、1 方波，2 三角波，3 噪声；音高 60 是中央 C' },
  音乐: { args: ['曲目'], doc: '从头播放「音乐」页里的第几首曲子，0 停止' },
  相撞: { args: ['x1', 'y1', '宽1', '高1', 'x2', 'y2', '宽2', '高2'], doc: '两个矩形有没有碰到，碰到为 1。x、y 是左上角，按屏幕坐标在 256 处绕回，所以从边缘露出一半的精灵也能判断；宽高至少为 1', value: true },
  较大: { args: ['a', 'b'], doc: '两个数里大的那个，大变量也可以', value: true },
  较小: { args: ['a', 'b'], doc: '两个数里小的那个，例如 较小(x + 2, 120)', value: true },
  相差: { args: ['a', 'b'], doc: '两个数相差多少，不分先后，不会绕回', value: true },
  存档: { args: ['编号', '值'], doc: '把一个数存进存档区，关掉网页也不会丢。编号 0–63，超出会绕回' },
  读档: { args: ['编号'], doc: '读出存档区里的数；从没存过则为 0', value: true },
  存大数: { args: ['编号', '值'], doc: '把 0–65535 的数存进存档区，占用「编号」和「编号 + 1」两格' },
  读大数: { args: ['编号'], doc: '读出用「存大数」存下的数，结果是 16 位', value: true },
});
export const DOU_CONSTS = dict<number>({ 上: 1, 下: 2, 左: 4, 右: 8, A键: 16, B键: 32, 开始键: 64, 选择键: 128, 真: 1, 假: 0 });

const FULL: Record<string, string> = { '，': ',', '；': ';', '（': '(', '）': ')', '｛': '{', '｝': '}', '【': '[', '】': ']', '＋': '+', '－': '-', '＝': '=', '＜': '<', '＞': '>', '！': '!', '　': ' ', '“': '"', '”': '"' };
const OPS2 = ['==', '!=', '<=', '>=', '&&', '||', '<<', '>>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^='];

function lex(src: string, bad: (e: unknown) => void): Tok[] {
  const out: Tok[] = [];
  const scan = (text: string, line: number) => {
    let i = 0;
    while (i < text.length) {
      const col = i;
      const c = FULL[text[i]] ?? text[i];
      const add = (t: Tok['t'], s: string, v = 0) => out.push({ t, s, v, line, col, len: i - col });
      if (/\s/.test(c)) { i++; continue; }
      if (c === '#' || text.startsWith('//', i)) break;
      if (c === '"') {
        let s = '';
        for (i++; ; i++) {
          if (i >= text.length) throw new DouError('字符串缺少右引号', { line, col, len: text.length - col });
          if ((FULL[text[i]] ?? text[i]) === '"') break;
          if (text.charCodeAt(i) > 126) throw new DouError(`字库里没有「${text[i]}」，屏幕上只能写英文、数字和符号`, { line, col: i, len: 1 });
          s += text[i];
        }
        i++;
        add('str', s);
        continue;
      }
      const num = /^(0x[\da-f]+|0b[01]+|\d+)/i.exec(text.slice(i));
      if (num) {
        i += num[0].length;
        add('num', num[0], Number(num[0]));
        continue;
      }
      const id = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(text.slice(i));
      if (id) {
        i += id[0].length;
        add('id', id[0]);
        continue;
      }
      const two = [...text.slice(i, i + 2)].map((x) => FULL[x] ?? x).join('');
      if (OPS2.includes(two)) { i += 2; add('op', two); continue; }
      if ('+-*/%&|^~!<>=(){}[],;'.includes(c)) { i++; add(c === ';' ? 'nl' : 'op', c); continue; }
      throw new DouError(`无法识别的字符「${text[i]}」`, { line, col, len: 1 });
    }
  };
  src.split(/\r?\n/).forEach((text, n) => {
    try { scan(text, n + 1); } catch (e) { bad(e); } // 一行有错不影响检查其他行
    out.push({ t: 'nl', s: '换行', v: 0, line: n + 1, col: text.length, len: 1 });
  });
  const last = out.at(-1)!;
  out.push({ ...last, t: 'end', s: '文件结尾' });
  return out;
}

// —— 语法树 ——
type Expr = { p: Pos } & (
  /** w：在 16 位式子里使用的值，仅当它与 v 不同时才有 */
  | { k: 'num'; v: number; w?: number }
  | { k: 'str'; s: string }
  | { k: 'name'; n: string }
  | { k: 'idx'; n: string; i: Expr }
  | { k: 'call'; n: string; a: Expr[] }
  | { k: 'bin'; op: string; a: Expr; b: Expr }
  | { k: 'un'; op: string; a: Expr }
);
type Stmt = { p: Pos } & (
  | { k: 'var'; list: { n: string; p: Pos; e?: Expr }[] }
  | { k: 'set'; to: Expr; e: Expr }
  | { k: 'expr'; e: Expr }
  | { k: 'if'; c: Expr; a: Stmt[]; b?: Stmt[] }
  | { k: 'while'; c?: Expr; a: Stmt[] }
  | { k: 'times'; n: Expr; a: Stmt[] }
  | { k: 'for'; v: string; from: Expr; to: Expr; step: number; a: Stmt[] }
  | { k: 'break' | 'continue' | 'wait' | 'halt' }
  | { k: 'return'; e?: Expr }
);
interface Func { n: string; params: string[]; body: Stmt[]; p: Pos; locals: Set<string>; wides: Set<string>; calls: Map<string, Pos>; returns: Expr[]; wide?: boolean }

const LEVELS = [['||', '或'], ['&&', '且'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
const LOGIC = ['==', '!=', '<', '>', '<=', '>=', '&&', '||'];
const fold = (op: string, a: number, b: number): number => {
  switch (op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return Math.trunc(a / b);
    case '%': return a % b;
    case '&': return a & b;
    case '|': return a | b;
    case '^': return a ^ b;
    case '<<': return a << b;
    case '>>': return a >> b;
    case '==': return +(a === b);
    case '!=': return +(a !== b);
    case '<': return +(a < b);
    case '>': return +(a > b);
    case '<=': return +(a <= b);
    case '>=': return +(a >= b);
    case '&&': return +(!!a && !!b);
    default: return +(!!a || !!b);
  }
};

export function compileDou(source: string): DouResult {
  const errors: AsmIssue[] = [];
  const lines: string[] = [];
  const map: number[] = [0];
  const names = new Map<string, string>();
  const wide = new Set<string>();
  const fail = (msg: string, p: Pos): never => { throw new DouError(msg, p); };
  const note = (e: unknown) => {
    if (!(e instanceof DouError)) throw e;
    errors.push({ line: e.pos.line, col: e.pos.col, len: Math.max(1, e.pos.len), msg: e.message });
  };
  const result = (): DouResult => ({ asm: lines.join('\n') + '\n', errors: errors.sort((a, b) => a.line - b.line), map, names, wide });

  const toks = lex(source, note);
  if (errors.length) return result();

  // ═════════ 语法分析 ═════════
  let i = 0;
  const cur = () => toks[i];
  const is = (s: string) => cur().s === s && cur().t !== 'str';
  const eat = (s: string) => (is(s) ? (i++, true) : false);
  const need = (s: string, why: string) => { if (!eat(s)) fail(`${why}，却看到了「${cur().s}」`, cur()); };
  const skipNl = () => { while (cur().t === 'nl') i++; };
  const endStmt = () => { if (cur().t !== 'nl' && cur().t !== 'end' && !is('}')) fail(`这里多出了「${cur().s}」，一行只写一条语句`, cur()); };

  const consts = new Map<string, number>(Object.entries(DOU_CONSTS));
  const globals = new Set<string>();
  /** 没有声明、由最外层的「从」顺带产生的循环变量 */
  const implicit = new Set<string>();
  /** 外层变量里的大变量 */
  const wides = new Set<string>();
  const arrays = new Map<string, number>();
  /** arrays 当中每格 16 位的。先连着放全部低字节，再放全部高字节，这样 8 位编号就够用 */
  const wideArrays = new Set<string>();
  const datas = new Map<string, { items: number[]; text: boolean }>();
  const funcs = new Map<string, Func>();
  const taken = (n: string) => reserved(n) || builtin(n) || n === '内存' || consts.has(n) || globals.has(n) || arrays.has(n) || datas.has(n) || funcs.has(n) || n in HWV;

  const newName = (what: string, scope?: Set<string>): Tok => {
    const t = cur();
    if (t.t !== 'id') fail(`这里应当是${what}的名字`, t);
    if (reserved(t.s)) fail(`「${t.s}」是豆语的关键字，不能当名字`, t);
    if (builtin(t.s) || t.s === '内存' || t.s in DOU_CONSTS || t.s in HWV) fail(`「${t.s}」是内置的名字，请换一个`, t);
    if (scope ? scope.has(t.s) : taken(t.s)) fail(`「${t.s}」已经定义过了`, t);
    i++;
    return t;
  };

  const expr = (lv = 0): Expr => {
    if (lv === LEVELS.length) return unary();
    let a = expr(lv + 1);
    while (cur().t !== 'str' && LEVELS[lv].includes(cur().s)) {
      const p = toks[i++];
      const op = p.s === '或' ? '||' : p.s === '且' ? '&&' : p.s;
      const b = expr(lv + 1);
      if (a.k === 'num' && b.k === 'num') {
        if ((op === '/' || op === '%') && !b.v) fail('除以了 0', p);
        a = { k: 'num', v: fold(op, a.v, b.v), p: a.p };
      } else a = { k: 'bin', op, a, b, p };
    }
    return a;
  };
  const unary = (): Expr => {
    const p = cur();
    if (eat('-')) {
      const a = unary();
      return a.k === 'num' ? { k: 'num', v: -a.v, p: a.p } : { k: 'un', op: '-', a, p };
    }
    if (eat('!') || eat('非')) return { k: 'un', op: '!', a: unary(), p };
    if (eat('~')) {
      const a = unary();
      return a.k === 'num' ? { ...a, v: ~a.v & 255, w: ~(a.w ?? a.v) & 0xffff } : { k: 'un', op: '~', a, p };
    }
    if (eat('(')) {
      const e = expr();
      need(')', '缺少右括号');
      return e;
    }
    i++;
    if (p.t === 'num') return { k: 'num', v: p.v, p };
    if (p.t === 'str') return { k: 'str', s: p.s, p };
    if (p.t !== 'id' || reserved(p.s)) { i--; fail(p.t === 'nl' || p.t === 'end' ? '这一行没有写完' : `这里需要一个值，却看到了「${p.s}」`, p); }
    if (eat('(')) {
      const a: Expr[] = [];
      if (!eat(')')) {
        do a.push(expr()); while (eat(','));
        need(')', '参数之间用逗号隔开，最后要有右括号');
      }
      return { k: 'call', n: p.s, a, p };
    }
    if (eat('[')) {
      const e = expr();
      need(']', '缺少右方括号');
      return { k: 'idx', n: p.s, i: e, p };
    }
    // 函数的参数和局部变量优先于外面的同名常量
    if (consts.has(p.s) && !func?.locals.has(p.s)) return { k: 'num', v: consts.get(p.s)!, p };
    if (p.s in HWV) return { k: 'num', v: HWV[p.s], p };
    return { k: 'name', n: p.s, p };
  };
  const constant = (what: string): number => {
    const p = cur();
    const e = expr();
    return e.k === 'num' ? e.v : fail(`${what}必须在编译时就能算出来，只能用数字和前面定义的常量`, p);
  };

  const block = (): Stmt[] => {
    skipNl();
    const open = cur();
    need('{', '这里应当用 { 开始一段代码');
    const out: Stmt[] = [];
    for (;;) {
      skipNl();
      if (eat('}')) return out;
      if (cur().t === 'end') {
        if (errors.length) return out; // 多半是前面的错误引起的，不再重复抱怨
        fail('这个 { 没有找到配对的 }', open);
      }
      try {
        out.push(stmt());
      } catch (e) {
        // 就地记下错误，从下一行接着读，免得整个函数后面都跟着报错
        note(e);
        recover(true);
      }
    }
  };
  const stmt = (): Stmt => {
    const p = cur();
    const s = p.t === 'id' ? p.s : '';
    switch (s) {
      case '变量': case '大变量': {
        i++;
        const list: { n: string; p: Pos; e?: Expr }[] = [];
        do {
          const t = newName(s, func ? func.locals : undefined);
          (func ? func.locals : globals).add(t.s);
          if (s === '大变量') (func ? func.wides : wides).add(t.s);
          list.push({ n: t.s, p: t, e: eat('=') ? expr() : undefined });
        } while (eat(','));
        endStmt();
        return { k: 'var', list, p };
      }
      case '如果': {
        i++;
        const c = expr();
        const a = block();
        const back = i;
        skipNl();
        if (!eat('否则')) { i = back; return { k: 'if', c, a, p }; }
        return { k: 'if', c, a, b: is('如果') ? [stmt()] : block(), p };
      }
      case '循环': i++; return { k: 'while', a: block(), p };
      case '当': { i++; const c = expr(); return { k: 'while', c, a: block(), p }; }
      case '重复': {
        i++;
        const n = expr();
        need('次', '应写成「重复 8 次 { … }」');
        return { k: 'times', n, a: block(), p };
      }
      case '从': {
        i++;
        const t = cur();
        if (t.t !== 'id' || reserved(t.s)) fail('应写成「从 i = 0 到 7 { … }」', t);
        i++;
        const scope = func?.locals ?? globals;
        // 函数里的计数循环不能借用主程序顺带产生的同名循环变量，否则会互相打乱、停不下来
        const borrowed = !!func && implicit.has(t.s);
        if (!scope.has(t.s) && (!globals.has(t.s) || borrowed)) {
          if (!borrowed && taken(t.s)) fail(`「${t.s}」已经有别的用途，请换一个循环变量`, t);
          scope.add(t.s);
          if (!func) implicit.add(t.s);
        }
        need('=', '循环变量后面应当是等号');
        const from = expr();
        need('到', '起始值后面应当是「到」');
        const to = expr();
        let step = 1;
        if (is('每次')) {
          const at = toks[i++];
          step = constant('「每次」后面的数');
          if (!step) fail('「每次」变化 0 的循环永远不会结束', at);
        }
        return { k: 'for', v: t.s, from, to, step, a: block(), p };
      }
      case '跳出': i++; endStmt(); return { k: 'break', p };
      case '继续': i++; endStmt(); return { k: 'continue', p };
      case '等待': i++; endStmt(); return { k: 'wait', p };
      case '停机': i++; endStmt(); return { k: 'halt', p };
      case '返回': {
        i++;
        if (!func) fail('「返回」只能写在函数里', p);
        const e = cur().t === 'nl' || is('}') ? undefined : expr();
        endStmt();
        if (e) func!.returns.push(e);
        return { k: 'return', e, p };
      }
      case '常量': case '数组': case '大数组': case '数据': case '函数':
        fail(`「${s}」只能写在最外层，不能放进大括号里`, p);
    }
    const e = expr();
    const op = cur();
    if (op.t === 'op' && (op.s === '=' || (OPS2.includes(op.s) && op.s.length === 2 && op.s[1] === '=' && !['==', '!=', '<=', '>='].includes(op.s)))) {
      if (e.k !== 'name' && e.k !== 'idx') fail(e.k === 'num' ? '等号左边是常量，不能改变' : '等号左边必须是变量或数组元素', { ...e.p });
      i++;
      const r = expr();
      endStmt();
      return { k: 'set', to: e, e: op.s === '=' ? r : { k: 'bin', op: op.s[0], a: e, b: r, p: op }, p };
    }
    if (e.k !== 'call') {
      const kw = Object.keys(DOU_KEYWORDS).find((k) => reserved(k) && p.s.startsWith(k) && p.s !== k);
      fail(kw ? `「${kw}」后面要留一个空格` : op.t === 'nl' ? '这一行只算了一个值，没有使用它' : `看不懂这一句，「${op.s}」不该出现在这里`, op.t === 'nl' ? p : op);
    }
    endStmt();
    return { k: 'expr', e, p };
  };

  let func: Func | null = null;
  const main: Stmt[] = [];
  /** 出错后跳到下一行，继续找其他错误 */
  const recover = (inBlock = false) => {
    let depth = 0;
    const from = cur().line;
    while (cur().t !== 'end') {
      if (is('{')) depth++;
      if (is('}')) {
        if (depth > 0) depth--;
        else if (inBlock) return;
      }
      if (cur().t === 'nl' && depth === 0 && cur().line >= from) return;
      i++;
    }
  };
  for (;;) {
    skipNl();
    if (cur().t === 'end') break;
    try {
      const p = cur();
      if (eat('}')) fail('多余的 }，前面没有配对的 {', p);
      if (eat('常量')) {
        do {
          const t = newName('常量');
          need('=', '常量必须给出数值');
          consts.set(t.s, constant('常量'));
        } while (eat(','));
        endStmt();
      } else if (is('数组') || is('大数组')) {
        const what = toks[i++].s;
        do {
          const t = newName(what);
          need('[', `应写成「${what} 名字[个数]」`);
          let n = is(']') ? 0 : constant('数组大小');
          const auto = is(']') && toks[i - 1].s === '[';
          need(']', '缺少右方括号');
          const init: Expr[] = [];
          if (eat('=')) {
            // 初值一直列到语句结束；逗号后面可以换行
            do { skipNl(); init.push(expr()); } while (eat(','));
            if (auto) n = init.length;
          } else if (auto) fail(`方括号里要写个数；后面列出初值时才能省略，例如「${what} ${t.s}[] = 1, 2, 3」`, t);
          if (n < 1 || n > 256) fail('数组大小应在 1 到 256 之间', t);
          if (init.length > n) fail(`「${t.s}」只有 ${n} 格，却给了 ${init.length} 个初值`, init[n].p);
          arrays.set(t.s, n);
          if (what === '大数组') wideArrays.add(t.s);
          init.forEach((e, k) => main.push({ k: 'set', to: { k: 'idx', n: t.s, i: { k: 'num', v: k, p: e.p }, p: e.p }, e, p: e.p }));
        } while (eat(','));
        endStmt();
      } else if (eat('数据')) {
        const t = newName('数据');
        need('=', '数据必须给出内容');
        const items: number[] = [];
        let text = false;
        do {
          skipNl();
          if (cur().t === 'str') { text = true; items.push(...[...cur().s].map((c) => c.charCodeAt(0))); i++; }
          else {
            const at = cur();
            const v = constant('数据');
            if (v < -128 || v > 255) fail(`${v} 放不进一个字节（0–255）`, at);
            items.push(v & 255);
          }
        } while (eat(','));
        endStmt();
        if (items.length > 256) fail(`一份数据最多 256 个数，这里有 ${items.length} 个`, t);
        datas.set(t.s, { items, text });
      } else if (eat('函数')) {
        const t = newName('函数');
        const f: Func = { n: t.s, params: [], body: [], p: t, locals: new Set(), wides: new Set(), calls: new Map(), returns: [] };
        need('(', '函数名后面应当是括号');
        if (!eat(')')) {
          do {
            const big = eat('大变量');
            const a = newName('参数', f.locals);
            f.locals.add(a.s);
            if (big) f.wides.add(a.s);
            f.params.push(a.s);
          } while (eat(','));
          need(')', '参数后面应当是右括号');
        }
        funcs.set(t.s, f);
        func = f;
        try { f.body = block(); } finally { func = null; }
      } else main.push(stmt());
    } catch (e) {
      note(e);
      recover();
    }
  }
  if (errors.length) return result();

  // ═════════ 生成代码 ═════════
  let srcLine = 0;
  let label = 0;
  let last = '';
  const emit = (s: string) => {
    // 刚存进去又立刻读出来：省掉读取
    // 只对变量这么做：硬件寄存器写进去和读出来未必一样
    if (/^LD  [RP]0, \[[vl]_/.test(s) && last === `ST  ${s.slice(8)}, ${s.slice(4, 6)}`) return;
    lines.push('    ' + s);
    map.push(srcLine);
    last = s;
  };
  const raw = (s: string) => { lines.push(s); map.push(0); last = ''; };
  const mark = (l: string) => raw(l + ':');
  const fresh = (what: string) => `_${what}${++label}`;
  const srcLines = source.split(/\r?\n/);
  let shown = 0;
  const at = (p: Pos) => {
    srcLine = p.line;
    if (shown !== p.line) {
      const keep = last;
      raw(`; ${p.line}│ ${srcLines[p.line - 1].trim()}`);
      last = keep;
      shown = p.line;
    }
  };
  const used = new Set<string>();
  const strings = new Map<string, string>();
  /** 编译器自己用的变量 → 字节数 */
  const temps = new Map<string, number>();
  let owner: Func | null = null;
  const loops: { brk: string; cont: string }[] = [];

  const known = () => [...globals, ...(owner?.locals ?? []), ...arrays.keys(), ...datas.keys(), ...funcs.keys(), ...consts.keys(), ...Object.keys(DOU_BUILTINS)];
  /** 局部变量在汇编里的名字。名字自带下划线时加上函数的序号，免得 a__b·c 和 a·b__c 撞在一起 */
  const local = (f: Func, n: string) => {
    const s = `${f.n}__${n}`;
    return s.split('__').length > 2 || s.includes('___') ? `l_${[...funcs.keys()].indexOf(f.n)}_${s}` : `l_${s}`;
  };
  const slot = (n: string, p: Pos): string => {
    if (owner?.locals.has(n)) return local(owner, n);
    if (globals.has(n)) return `v_${n}`;
    if (arrays.has(n) || datas.has(n)) return fail(`「${n}」是一串数据，要写成 ${n}[编号]`, p);
    if (funcs.has(n) || n in DOU_BUILTINS) return fail(`「${n}」是函数，调用时要加括号：${n}(…)`, p);
    return fail(`没有「${n}」这个变量${suggest(n, known()) || '，需要先用「变量」声明'}`, p);
  };
  const byte = (v: number, p: Pos) => (v < -128 || v > 255 ? fail(`${v} 超出了一个字节的范围（0–255）${v > 255 && v < 65536 ? '，更大的数请用「大变量」或「大数组」' : ''}`, p) : v & 255);
  const word = (e: Expr & { k: 'num' }) => {
    const v = e.w ?? e.v;
    return v < -32768 || v > 65535 ? fail(`${v} 超出了大变量的范围（0–65535）`, e.p) : v & 0xffff;
  };
  const wideName = (n: string, f = owner) => (f?.locals.has(n) ? f.wides.has(n) : globals.has(n) && wides.has(n));
  /** 式子的结果是不是 16 位的 */
  const isWide = (e: Expr, f = owner): boolean => {
    switch (e.k) {
      case 'name': return wideName(e.n, f);
      case 'idx': return wideArrays.has(e.n);
      case 'un': return e.op !== '!' && isWide(e.a, f);
      case 'bin': return !LOGIC.includes(e.op) && (isWide(e.a, f) || isWide(e.b, f));
      case 'call': {
        const g = funcs.get(e.n);
        if (!g) return e.n === '读大数' || (['较大', '较小', '相差'].includes(e.n) && e.a.some((x) => isWide(x, f)));
        if (g.wide === undefined) {
          g.wide = false; // 先占位，遇到递归也不会绕圈；递归本身稍后报错
          g.wide = g.returns.some((x) => isWide(x, g));
        }
        return g.wide;
      }
      default: return false;
    }
  };
  const table = (n: string, p: Pos): string => (arrays.has(n) ? `v_${n}` : datas.has(n) ? `d_${n}` : fail(globals.has(n) || owner?.locals.has(n) ? `「${n}」是单个变量，不能用方括号` : `没有「${n}」这个数组${suggest(n, [...arrays.keys(), ...datas.keys()])}`, p));

  /** 一条 LD/MOV 就能取得的值；返回放进寄存器 r 的指令 */
  const simple = (e: Expr, r: string): string | null => {
    if (e.k === 'num') return `MOV ${r}, ${byte(e.v, e.p)}`;
    if (e.k === 'name') return `LD  ${r}, [${slot(e.n, e.p)}]`;
    return null;
  };
  /** 拆出地址：常量部分 + 不超过 255 的变化部分 */
  const address = (e: Expr): { base: number; dyn: Expr | null } => {
    if (e.k === 'num') return { base: e.v, dyn: null };
    if (e.k === 'bin' && e.op === '+') {
      const a = address(e.a), b = address(e.b);
      return { base: a.base + b.base, dyn: a.dyn && b.dyn ? { ...e, a: a.dyn, b: b.dyn } : (a.dyn ?? b.dyn) };
    }
    return { base: 0, dyn: e };
  };
  const location = (e: Expr & { k: 'idx' }): { base: string; dyn: Expr | null } => {
    if (e.n === '内存') {
      const a = address(e.i);
      if (a.base < 0 || a.base > 65535) fail(`地址 ${a.base} 超出 64KB`, e.p);
      return { base: String(a.base), dyn: a.dyn };
    }
    const t = table(e.n, e.p);
    if (e.i.k === 'num') {
      const size = arrays.get(e.n) ?? datas.get(e.n)!.items.length;
      if (e.i.v < 0 || e.i.v >= size) fail(`「${e.n}」只有 ${size} 个，编号应在 0 到 ${size - 1} 之间`, e.i.p);
      return { base: `${t}+${e.i.v}`, dyn: null };
    }
    return { base: t, dyn: e.i };
  };

  /** 求值，结果放在 R0。会改动其他寄存器。16 位的式子只留下低字节。 */
  const value = (e: Expr): void => {
    const s = simple(e, 'R0');
    if (s) return emit(s);
    if (isWide(e) && e.k !== 'idx') return wideValue(e); // 大数组的低字节可以直接读
    switch (e.k) {
      case 'str': return fail('文字只能用在「写字」里', e.p);
      case 'idx': {
        const l = location(e);
        if (!l.dyn) return emit(`LD  R0, [${l.base}]`);
        if (e.n === '内存' && isWide(l.dyn)) { farAddress(l.dyn, l.base); return emit('LD  R0, [P0]'); }
        value(l.dyn);
        return emit(`LD  R0, [${l.base}+R0]`);
      }
      case 'call': return call(e, true);
      case 'un':
        if (e.op === '!') return bool(e);
        value(e.a);
        return emit(e.op === '-' ? 'NEG R0' : 'NOT R0');
      case 'bin': {
        if (LOGIC.includes(e.op)) return bool(e);
        let { a, b } = e;
        const { op } = e;
        if (a.k === 'num' && '+*&|^'.includes(op)) [a, b] = [b, a]; // 常数放右边，代码更短
        if (b.k === 'num') {
          const v = byte(b.v, b.p);
          const sh = Math.log2(v);
          const imm = { '+': 'ADD', '-': 'SUB', '&': 'AND', '|': 'OR ', '^': 'XOR', '<<': 'SHL', '>>': 'SHR' }[op];
          if ('/%'.includes(op) && !v) fail('除以了 0', b.p);
          if (imm) { value(a); return emit(`${imm} R0, ${v}`); }
          if (Number.isInteger(sh)) {
            // 乘除 2 的整数次方，换成更快的移位
            value(a);
            if (op === '%') return emit(`AND R0, ${v - 1}`);
            if (sh) emit(`${op === '*' ? 'SHL' : 'SHR'} R0, ${sh}`);
            return;
          }
        }
        operands(a, b);
        return emit(`${{ '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '%': 'MOD', '&': 'AND', '|': 'OR ', '^': 'XOR', '<<': 'SHL', '>>': 'SHR' }[op]} R0, R1`);
      }
    }
  };
  /** 左值进 R0，右值进 R1 */
  const operands = (a: Expr, b: Expr) => {
    const right = simple(b, 'R1');
    if (right) { value(a); return emit(right); }
    const left = simple(a, 'R0');
    if (left && !hasCall(b)) { value(b); emit('MOV R1, R0'); return emit(left); }
    value(a);
    emit('PUSH R0');
    value(b);
    emit('MOV R1, R0');
    emit('POP R0');
  };
  /** 用大变量算出的地址，放进 P0 */
  const farAddress = (dyn: Expr, base: string) => {
    wideValue(dyn);
    if (base !== '0') emit(`ADD P0, ${base}`);
  };

  /** 按 16 位求值，结果放在 P0（R0 是低字节） */
  const wideValue = (e: Expr): void => {
    if (e.k === 'num') return emit(`MOV P0, ${word(e)}`);
    if (e.k === 'name' && wideName(e.n)) return emit(`LD  P0, [${slot(e.n, e.p)}]`);
    if (e.k === 'idx' && isWide(e)) {
      const l = location(e), n = arrays.get(e.n)!;
      if (l.dyn) value(l.dyn);
      const at = l.dyn ? '+R0' : '';
      emit(`LD  R1, [${l.base}+${n}${at}]`);
      return emit(`LD  R0, [${l.base}${at}]`);
    }
    if (e.k === 'call' && isWide(e)) return call(e, true);
    if (e.k === 'un' && e.op !== '!') {
      wideValue(e.a);
      emit('NOT R0');
      emit('NOT R1');
      if (e.op === '-') emit('INC P0');
      return;
    }
    if (e.k !== 'bin' || LOGIC.includes(e.op)) { value(e); return emit('MOV R1, 0'); }
    let { a, b } = e;
    const { op } = e;
    if (a.k === 'num' && '+*&|^'.includes(op)) [a, b] = [b, a];
    if (b.k === 'num') {
      const v = word(b);
      if ('/%'.includes(op) && !v) fail('除以了 0', b.p);
      if (op === '+' || op === '-') { wideValue(a); return emit(`${op === '+' ? 'ADD' : 'SUB'} P0, ${v}`); }
      if (op === '<<' || op === '>>') { wideValue(a); return shift(op, v); }
      const sh = Math.log2(v);
      if ('*/%'.includes(op) && Number.isInteger(sh)) {
        wideValue(a);
        if (op !== '%') return shift(op === '*' ? '<<' : '>>', sh);
        return mask('AND', v - 1);
      }
      const bits = { '&': 'AND', '|': 'OR ', '^': 'XOR' }[op];
      if (bits) { wideValue(a); return mask(bits, v); }
    }
    wideOperands(a, b);
    switch (op) {
      case '+': return emit('ADD P0, P1');
      case '-': return emit('SUB P0, P1');
      case '&': case '|': case '^': {
        const m = { '&': 'AND', '|': 'OR ', '^': 'XOR' }[op];
        emit(`${m} R0, R2`);
        return emit(`${m} R1, R3`);
      }
    }
    const lib = { '*': '大乘', '/': '大除', '%': '大除', '<<': '大左移', '>>': '大右移' }[op]!;
    used.add(lib);
    emit(`CALL lib_${lib}`);
    if (op === '%') emit('MOV P0, P2');
  };
  const mask = (mn: string, v: number) => { emit(`${mn} R0, ${v & 255}`); emit(`${mn} R1, ${v >> 8}`); };
  /** P0 移动固定的位数 */
  const shift = (op: '<<' | '>>', n: number) => {
    const [to, from, go, back] = op === '<<' ? ['R1', 'R0', 'SHL', 'SHR'] : ['R0', 'R1', 'SHR', 'SHL'];
    if (!n) return;
    if (n > 15) return emit('MOV P0, 0');
    if (n > 7) {
      emit(`MOV ${to}, ${from}`);
      emit(`MOV ${from}, 0`);
      if (n > 8) emit(`${go} ${to}, ${n - 8}`);
      return;
    }
    emit(`${go} ${to}, ${n}`);
    emit(`MOV R2, ${from}`);
    emit(`${back} R2, ${8 - n}`);
    emit(`OR  ${to}, R2`);
    emit(`${go} ${from}, ${n}`);
  };
  /** 左值进 P0，右值进 P1 */
  const wideOperands = (a: Expr, b: Expr) => {
    if (b.k === 'num') { wideValue(a); return emit(`MOV P1, ${word(b)}`); }
    if (b.k === 'name') {
      wideValue(a);
      const s = slot(b.n, b.p);
      if (wideName(b.n)) return emit(`LD  P1, [${s}]`);
      emit(`LD  R2, [${s}]`);
      return emit('MOV R3, 0');
    }
    wideValue(a);
    emit('PUSH P0');
    wideValue(b);
    emit('MOV P1, P0');
    emit('POP P0');
  };
  /** 求值并存进变量 */
  const store = (n: string, p: Pos, e: Expr) => {
    const t = slot(n, p);
    if (wideName(n)) { wideValue(e); emit(`ST  [${t}], P0`); }
    else { value(e); emit(`ST  [${t}], R0`); }
  };
  /** 次数、要写出的数：直接写大于 255 的数字也行，不必先存进大变量 */
  const bigOrWide = (e: Expr) => isWide(e) || (e.k === 'num' && e.v > 255);
  /** 求值并按「是否为零」设置标志 */
  const test = (e: Expr) => {
    if (isWide(e)) { wideValue(e); emit('OR  R0, R1'); }
    else { value(e); emit('TST R0, 255'); }
  };
  const hasCall = (e: Expr): boolean => e.k === 'call' ? funcs.has(e.n) || e.a.some(hasCall) : e.k === 'bin' ? hasCall(e.a) || hasCall(e.b) : e.k === 'un' ? hasCall(e.a) : e.k === 'idx' ? hasCall(e.i) : false;

  /** 把条件变成 0 或 1 */
  const bool = (e: Expr) => {
    const no = fresh('假'), end = fresh('毕');
    jumpUnless(e, no);
    emit('MOV R0, 1');
    emit(`JMP ${end}`);
    mark(no);
    emit('MOV R0, 0');
    mark(end);
  };
  const jumpUnless = (e: Expr, to: string): void => {
    if (e.k === 'num') { if (!e.v) emit(`JMP ${to}`); return; }
    if (e.k === 'un' && e.op === '!') return jumpIf(e.a, to);
    if (e.k === 'bin') {
      if (e.op === '&&') { jumpUnless(e.a, to); return jumpUnless(e.b, to); }
      if (e.op === '||') {
        const yes = fresh('真');
        jumpIf(e.a, yes);
        jumpUnless(e.b, to);
        return mark(yes);
      }
      const j = compare(e);
      if (j) return emit(`${j[1]} ${to}`);
    }
    test(e);
    emit(`JZ  ${to}`);
  };
  const jumpIf = (e: Expr, to: string): void => {
    if (e.k === 'num') { if (e.v) emit(`JMP ${to}`); return; }
    if (e.k === 'un' && e.op === '!') return jumpUnless(e.a, to);
    if (e.k === 'bin') {
      if (e.op === '||') { jumpIf(e.a, to); return jumpIf(e.b, to); }
      if (e.op === '&&') {
        const no = fresh('假');
        jumpUnless(e.a, no);
        jumpIf(e.b, to);
        return mark(no);
      }
      const j = compare(e);
      if (j) return emit(`${j[0]} ${to}`);
    }
    test(e);
    emit(`JNZ ${to}`);
  };
  /** 生成比较指令，返回 [成立时的跳转, 不成立时的跳转] */
  const compare = (e: Expr & { k: 'bin' }): [string, string] | null => {
    const t: Record<string, [string, string]> = { '==': ['JZ ', 'JNZ'], '!=': ['JNZ', 'JZ '], '<': ['JC ', 'JNC'], '>=': ['JNC', 'JC '] };
    let { op, a, b } = e;
    if (isWide(a) || isWide(b)) {
      if (!t[op] && op !== '>' && op !== '<=') return null;
      const flip = op === '>' || op === '<=';
      if (!flip && b.k === 'num') { wideValue(a); emit(`CMP P0, ${word(b)}`); }
      else { wideOperands(a, b); emit(flip ? 'CMP P1, P0' : 'CMP P0, P1'); }
      return t[op === '>' ? '<' : op === '<=' ? '>=' : op];
    }
    if ((op === '>' || op === '<=') && (hasCall(a) || hasCall(b))) {
      // 函数可能改动变量，必须保持从左到右求值，只把比较反过来
      operands(a, b);
      emit('CMP R1, R0');
      return op === '>' ? t['<'] : t['>='];
    }
    if (op === '>' || op === '<=') { [a, b] = [b, a]; op = op === '>' ? '<' : '>='; }
    if (!t[op]) return null;
    if (b.k === 'num') { value(a); emit(`CMP R0, ${byte(b.v, b.p)}`); }
    else { operands(a, b); emit('CMP R0, R1'); }
    return t[op];
  };

  /** 依次把参数存到硬件寄存器 */
  const poke = (pairs: [Expr, string, boolean?][]) => {
    const deep = pairs.some(([e], k) => k > 0 && clobbers(e));
    const calc = (e: Expr, big?: boolean) => { (big ? wideValue : value)(e); return big ? 'P0' : 'R0'; };
    if (!deep) for (const [e, r, big] of pairs) { const reg = calc(e, big); emit(`ST  [${r}], ${reg}`); }
    else {
      // 后面的参数里还有绘图或函数调用，先全部算好再一起写
      for (const [e, , big] of pairs) emit(`PUSH ${calc(e, big)}`);
      for (const [, r, big] of [...pairs].reverse()) { const reg = big ? 'P0' : 'R0'; emit(`POP ${reg}`); emit(`ST  [${r}], ${reg}`); }
    }
  };
  const clobbers = (e: Expr): boolean => e.k === 'call' ? funcs.has(e.n) || !['按住', '刚按', '随机', '相撞', '较大', '较小', '相差'].includes(e.n) || e.a.some(clobbers) : e.k === 'bin' ? clobbers(e.a) || clobbers(e.b) : e.k === 'un' ? clobbers(e.a) : e.k === 'idx' ? clobbers(e.i) : false;
  const gpu = (cmd: string, pairs: [Expr, string][]) => {
    poke(pairs);
    emit(`MOV R0, ${cmd}`);
    emit('ST  [GCMD], R0');
  };

  const call = (e: Expr & { k: 'call' }, want: boolean): void => {
    const { n, a } = e;
    const f = funcs.get(n);
    const b = Object.hasOwn(DOU_BUILTINS, n) ? DOU_BUILTINS[n] : null;
    if (!f && !b) return fail(`没有「${n}」这个函数${suggest(n, [...funcs.keys(), ...Object.keys(DOU_BUILTINS)])}`, e.p);
    const want_n = f ? f.params.length : b!.args.length;
    if (a.length !== want_n) return fail(`「${n}」需要 ${want_n} 个参数（${(f ? f.params : b!.args).join('，')}），这里给了 ${a.length} 个`, e.p);
    if (f) {
      owner?.calls.set(n, e.p);
      const to = f.params.map((x) => ({ t: local(f, x), big: f.wides.has(x), reg: f.wides.has(x) ? 'P0' : 'R0' }));
      const calc = (x: Expr, k: number) => (to[k].big ? wideValue : value)(x);
      if (a.slice(1).some(hasCall)) {
        a.forEach((x, k) => { calc(x, k); emit(`PUSH ${to[k].reg}`); });
        for (const { t, reg } of [...to].reverse()) { emit(`POP ${reg}`); emit(`ST  [${t}], ${reg}`); }
      } else a.forEach((x, k) => { calc(x, k); emit(`ST  [${to[k].t}], ${to[k].reg}`); });
      emit(`CALL f_${n}`);
      last = '';
      return;
    }
    if (want && !b!.value) return fail(`「${n}」不会得到一个值，不能用在式子里`, e.p);
    const text = (x: Expr): string => {
      if (x.k === 'str') {
        if (!strings.has(x.s)) strings.set(x.s, `s_${strings.size + 1}`);
        return strings.get(x.s)!;
      }
      if (x.k === 'name' && datas.has(x.n)) return `d_${x.n}`;
      return fail('这里应当是一段文字，例如 "HELLO"', x.p);
    };
    switch (n) {
      case '清屏': return gpu('CMD_CLS', [[a[0], 'GCOL']]);
      case '画点': return gpu('CMD_PIXEL', [[a[0], 'GX'], [a[1], 'GY'], [a[2], 'GCOL']]);
      case '取点': gpu('CMD_READ', [[a[0], 'GX'], [a[1], 'GY']]); return emit('LD  R0, [GCOL]');
      case '画线': return gpu('CMD_LINE', [[a[0], 'GX'], [a[1], 'GY'], [a[2], 'GW'], [a[3], 'GH'], [a[4], 'GCOL']]);
      case '方块': case '方框': return gpu(n === '方块' ? 'CMD_BOX' : 'CMD_FRAME', [[a[0], 'GX'], [a[1], 'GY'], [a[2], 'GW'], [a[3], 'GH'], [a[4], 'GCOL']]);
      case '圆': case '圆圈': return gpu(n === '圆' ? 'CMD_DISC' : 'CMD_CIRCLE', [[a[0], 'GX'], [a[1], 'GY'], [a[2], 'GW'], [a[3], 'GCOL']]);
      case '盖章': return gpu('CMD_STAMP', [[a[0], 'GTILE'], [a[1], 'GX'], [a[2], 'GY']]);
      case '写字': {
        const t = text(a[2]);
        poke([[a[0], 'GX'], [a[1], 'GY'], [a[3], 'GCOL']]);
        emit(`MOV P1, ${t}`);
        used.add(n);
        return emit('CALL lib_写字');
      }
      case '写数': {
        const big = bigOrWide(a[2]);
        const t = big ? 't_大数' : 't_数';
        poke([[a[0], 'GX'], [a[1], 'GY'], [a[2], t, big], [a[3], 'GCOL']]);
        temps.set(t, big ? 2 : 1);
        used.add(big ? '写大数' : n);
        return emit(`CALL lib_${big ? '写大数' : n}`);
      }
      case '精灵': {
        if (a[0].k === 'num') {
          const k = a[0].v;
          if (k < 0 || k > 63) return fail('精灵编号应在 0 到 63 之间', a[0].p);
          return poke([1, 2, 3, 4].map((x) => [a[x], `SPRITES+${k * 4 + x - 1}`]));
        }
        for (const x of a) { value(x); emit('PUSH R0'); }
        for (const r of ['R5', 'R4', 'R3', 'R2', 'R1']) emit(`POP ${r}`);
        emit('SHL R1, 2');
        return ['R2', 'R3', 'R4', 'R5'].forEach((r, k) => emit(`ST  [SPRITES+${k}+R1], ${r}`));
      }
      case '图层': return poke([[a[0], 'VIDEO']]);
      case '滚动': return poke([[a[0], 'SCROLLX'], [a[1], 'SCROLLY']]);
      case '铺图': case '看图': {
        used.add('地图');
        for (const x of a) { value(x); emit('PUSH R0'); }
        if (n === '铺图') emit('POP R4');
        emit('POP R1');
        emit('POP R0');
        emit('CALL lib_地图');
        return emit(n === '铺图' ? 'ST  [P1], R4' : 'LD  R0, [P1]');
      }
      case '颜色': {
        for (const x of a) { value(x); emit('PUSH R0'); }
        for (const r of ['R5', 'R4', 'R3', 'R0']) emit(`POP ${r}`);
        emit('MOV R1, 3');
        emit('MUL R0, R1');
        return ['R3', 'R4', 'R5'].forEach((r, k) => emit(`ST  [PALETTE+${k}+R0], ${r}`));
      }
      case '按住': case '刚按': {
        // 结果非零即为真
        const reg = n === '按住' ? 'PAD' : 'PADNEW';
        if (a[0].k === 'num') { emit(`LD  R0, [${reg}]`); return emit(`AND R0, ${byte(a[0].v, a[0].p)}`); }
        value(a[0]);
        emit(`LD  R1, [${reg}]`);
        return emit('AND R0, R1');
      }
      case '随机': {
        if (a[0].k === 'num') {
          const v = a[0].v;
          if (v < 1 || v > 256) return fail('随机的上限应在 1 到 256 之间', a[0].p);
          emit('RND R0');
          if (v === 256) return;
          if (Number.isInteger(Math.log2(v))) return emit(`AND R0, ${v - 1}`);
          emit(`MOV R1, ${v}`);
        } else { value(a[0]); emit('MOV R1, R0'); emit('RND R0'); }
        return emit('MULH R0, R1');
      }
      case '音符': {
        for (const x of a) { value(x); emit('PUSH R0'); }
        for (const r of ['R3', 'R2', 'R1', 'R0']) emit(`POP ${r}`);
        emit('SHL R0, 3');
        emit('ST  [CH0+VOL+R0], R2');
        emit('ST  [CH0+DECAY+R0], R3');
        return emit('ST  [CH0+NOTE+R0], R1');
      }
      case '音乐': return poke([[a[0], 'SONG']]);
      case '较大': case '较小': case '相差': {
        const big = isWide(e), end = fresh('比完'), [x, y] = big ? ['P0', 'P1'] : ['R0', 'R1'];
        (big ? wideOperands : operands)(a[0], a[1]);
        emit(`${n === '相差' ? 'SUB' : 'CMP'} ${x}, ${y}`);
        emit(`${n === '较小' ? 'JC ' : 'JNC'} ${end}`);
        if (n !== '相差') emit(`MOV ${x}, ${y}`);
        else if (big) { emit('NOT R0'); emit('NOT R1'); emit('INC P0'); }
        else emit('NEG R0');
        return mark(end);
      }
      case '相撞':
        for (const x of a) { value(x); emit('PUSH R0'); }
        for (let r = 7; r >= 0; r--) emit(`POP R${r}`);
        used.add(n);
        return emit('CALL lib_相撞');
      case '存档':
        if (a[0].k === 'num') return poke([[a[1], `SAVERAM+${byte(a[0].v, a[0].p) & 63}`]]);
        value(a[0]);
        emit('PUSH R0');
        value(a[1]);
        emit('POP R1');
        emit('AND R1, 63');
        return emit('ST  [SAVERAM+R1], R0');
      case '读档':
        if (a[0].k === 'num') return emit(`LD  R0, [SAVERAM+${byte(a[0].v, a[0].p) & 63}]`);
        value(a[0]);
        emit('AND R0, 63');
        return emit('LD  R0, [SAVERAM+R0]');
      case '存大数': case '读大数': {
        const save = n === '存大数';
        if (a[0].k === 'num') {
          const k = a[0].v;
          if (k < 0 || k > 62) return fail('大数要占两格，编号应在 0 到 62 之间', a[0].p);
          if (save) wideValue(a[1]);
          return emit(save ? `ST  [SAVERAM+${k}], P0` : `LD  P0, [SAVERAM+${k}]`);
        }
        value(a[0]);
        if (save) { emit('PUSH R0'); wideValue(a[1]); emit('POP R2'); } else emit('MOV R2, R0');
        ['R0', 'R1'].forEach((r, k) => {
          if (k) emit('INC R2');
          emit('AND R2, 63');
          emit(save ? `ST  [SAVERAM+R2], ${r}` : `LD  ${r}, [SAVERAM+R2]`);
        });
        return;
      }
    }
  };

  const body = (list: Stmt[]) => {
    for (const s of list) {
      try {
        one(s);
      } catch (e) {
        note(e);
      }
    }
  };
  const loop = (s: Stmt[], cont: string, brk: string) => {
    loops.push({ brk, cont });
    body(s);
    loops.pop();
  };
  const one = (s: Stmt): void => {
    at(s.p);
    switch (s.k) {
      case 'var':
        for (const v of s.list) if (v.e) store(v.n, v.p, v.e);
        return;
      case 'set': {
        const { to, e } = s;
        if (to.k === 'name') return store(to.n, to.p, e);
        if (to.k !== 'idx') return;
        if (datas.has(to.n)) fail(`「${to.n}」是只读数据，需要修改请用「数组」`, to.p);
        const l = location(to);
        if (wideArrays.has(to.n)) {
          let at = '';
          if (!l.dyn) wideValue(e);
          else {
            const idx = simple(l.dyn, 'R2');
            if (idx && !hasCall(e)) { wideValue(e); emit(idx); }
            else { value(l.dyn); emit('PUSH R0'); wideValue(e); emit('POP R2'); }
            at = '+R2';
          }
          emit(`ST  [${l.base}+${arrays.get(to.n)!}${at}], R1`);
          return emit(`ST  [${l.base}${at}], R0`);
        }
        if (!l.dyn) { value(e); return emit(`ST  [${l.base}], R0`); }
        if (to.n === '内存' && isWide(l.dyn)) {
          farAddress(l.dyn, l.base);
          emit('PUSH P0');
          value(e);
          emit('POP P1');
          return emit('ST  [P1], R0');
        }
        const idx = simple(l.dyn, 'R1');
        if (idx && !hasCall(e)) { value(e); emit(idx); }
        else { value(l.dyn); emit('PUSH R0'); value(e); emit('POP R1'); }
        return emit(`ST  [${l.base}+R1], R0`);
      }
      case 'expr': return call(s.e as Expr & { k: 'call' }, false);
      case 'if': {
        const no = fresh('否则');
        jumpUnless(s.c, no);
        body(s.a);
        if (!s.b) return mark(no);
        const end = fresh('如果完');
        emit(`JMP ${end}`);
        mark(no);
        body(s.b);
        return mark(end);
      }
      case 'while': {
        const top = fresh('循环'), end = fresh('循环完');
        mark(top);
        if (s.c) jumpUnless(s.c, end);
        loop(s.a, top, end);
        srcLine = s.p.line;
        emit(`JMP ${top}`);
        return mark(end);
      }
      case 'times': {
        const c = fresh('计数'), top = fresh('重复'), next = fresh('下一次'), end = fresh('重复完');
        const big = bigOrWide(s.n), reg = big ? 'P0' : 'R0';
        temps.set(c, big ? 2 : 1);
        (big ? wideValue : value)(s.n);
        emit(`ST  [${c}], ${reg}`);
        emit(big ? 'OR  R0, R1' : 'TST R0, 255');
        emit(`JZ  ${end}`);
        mark(top);
        loop(s.a, next, end);
        srcLine = s.p.line;
        mark(next);
        emit(`LD  ${reg}, [${c}]`);
        emit(`DEC ${reg}`);
        emit(`ST  [${c}], ${reg}`);
        emit(`JNZ ${top}`);
        return mark(end);
      }
      case 'for': {
        const v = slot(s.v, s.p), top = fresh('从'), next = fresh('下一个'), end = fresh('从完');
        const me: Expr = { k: 'name', n: s.v, p: s.p };
        const reg = wideName(s.v) ? 'P0' : 'R0';
        const up = s.step > 0, size = Math.abs(s.step);
        const num = (v: number): Expr => ({ k: 'num', v, p: s.p });
        if (reg === 'R0' && (isWide(s.to) || (!up && isWide(s.from)))) fail(`${up ? '终点' : '起点或终点'}可能超过 255，循环变量「${s.v}」要先声明成「大变量」`, s.p);
        store(s.v, s.p, s.from);
        if (!(s.from.k === 'num' && s.to.k === 'num' && (up ? s.from.v >= 0 && s.from.v <= s.to.v : s.to.v >= 0 && s.from.v >= s.to.v))) jumpUnless({ k: 'bin', op: up ? '<=' : '>=', a: me, b: s.to, p: s.p }, end);
        mark(top);
        loop(s.a, next, end);
        srcLine = s.p.line;
        mark(next);
        jumpUnless({ k: 'bin', op: up ? '<' : '>', a: me, b: s.to, p: s.p }, end);
        // 剩下的距离不够一步就结束，这样加减都不会越过 0 或 255 绕回去
        if (size > 1) jumpUnless({ k: 'bin', op: '>=', a: { k: 'bin', op: '-', a: up ? s.to : me, b: up ? me : s.to, p: s.p }, b: num(size), p: s.p }, end);
        emit(`LD  ${reg}, [${v}]`);
        emit(size === 1 ? `${up ? 'INC' : 'DEC'} ${reg}` : `${up ? 'ADD' : 'SUB'} ${reg}, ${size}`);
        emit(`ST  [${v}], ${reg}`);
        emit(`JMP ${top}`);
        return mark(end);
      }
      case 'break': case 'continue': {
        const l = loops.at(-1);
        if (!l) fail(`「${s.k === 'break' ? '跳出' : '继续'}」只能写在循环里`, s.p);
        return emit(`JMP ${s.k === 'break' ? l!.brk : l!.cont}`);
      }
      case 'wait': return emit('WAIT');
      case 'halt': return emit('HLT');
      case 'return':
        if (s.e) (owner?.wide ? wideValue : value)(s.e);
        return emit('RET');
    }
  };

  raw('; 本文件由豆语编译器生成；「12│」后面是对应的豆语源代码');
  body(main);
  emit('HLT');
  for (const f of funcs.values()) {
    raw('');
    mark(`f_${f.n}`);
    owner = f;
    isWide({ k: 'call', n: f.n, a: [], p: f.p }); // 确定返回值是 8 位还是 16 位
    body(f.body);
    srcLine = f.body.at(-1)?.p.line ?? f.p.line;
    if (last !== 'RET') emit('RET');
    owner = null;
  }
  srcLine = 0;

  // 递归检查：变量是静态分配的，递归会互相覆盖
  const visit = (n: string, path: string[]): void => {
    for (const [c, p] of funcs.get(n)!.calls) {
      if (c === path[0]) return note(new DouError(`函数「${c}」直接或间接调用了自己；豆语不支持递归，请改用循环`, p));
      if (!path.includes(c)) visit(c, [...path, c]);
    }
  };
  for (const n of funcs.keys()) visit(n, [n]);

  const lib: Record<string, string> = {
    相撞: `
; —— 内置：矩形 (R0,R1,宽 R2,高 R3) 与 (R4,R5,宽 R6,高 R7) 相碰则 R0 = 1 ——
lib_相撞:
    SUB R4, R0          ; 第二个在右边多远
    CMP R4, R2
    JC  .比高
    NEG R4              ; 换个方向：第一个在右边多远
    CMP R4, R6
    JNC .没有
.比高:
    SUB R5, R1
    CMP R5, R3
    JC  .有
    NEG R5
    CMP R5, R7
    JNC .没有
.有:
    MOV R0, 1
    RET
.没有:
    MOV R0, 0
    RET`,
    写字: `
; —— 内置：把 P1 指向的文字写到屏幕，遇 0 结束 ——
lib_写字:
    LD  R0, [P1+]
    TST R0, 255
    JZ  .完
    ST  [PUTC], R0
    JMP lib_写字
.完:
    RET`,
    写数: `
; —— 内置：把 t_数 写成十进制，不写前面的 0 ——
lib_写数:
    LD  R0, [t_数]
    MOV R3, 0
    MOV R2, 100
    CALL .一位
    MOV R2, 10
    CALL .一位
    ADD R0, '0'
    ST  [PUTC], R0
    RET
.一位:
    MOV R1, R0
    DIV R1, R2
    MOD R0, R2
    OR  R3, R1
    JZ  .略过
    ADD R1, '0'
    ST  [PUTC], R1
.略过:
    RET`,
    写大数: `
; —— 内置：把 t_大数（16 位）写成十进制，不写前面的 0 ——
lib_写大数:
    LD  P0, [t_大数]
    MOV R6, 0           ; 是否已经写过数字
    MOV P1, 10000
    CALL .一位
    MOV P1, 1000
    CALL .一位
    MOV P1, 100
    CALL .一位
    MOV P1, 10
    CALL .一位
    ADD R0, '0'
    ST  [PUTC], R0
    RET
.一位:
    MOV R5, '0'
.减:
    CMP P0, P1
    JC  .够了
    SUB P0, P1
    INC R5
    MOV R6, 1
    JMP .减
.够了:
    TST R6, 255
    JZ  .略过
    ST  [PUTC], R5
.略过:
    RET`,
    大乘: `
; —— 内置：P0 = P0 × P1，只留低 16 位 ——
lib_大乘:
    MOV R4, R0
    MULH R4, R2
    MUL R1, R2
    MUL R3, R0
    MUL R0, R2
    ADD R1, R3
    ADD R1, R4
    RET`,
    大除: `
; —— 内置：P0 = P0 ÷ P1，余数放在 P2；除以 0 得 65535 ——
lib_大除:
    MOV P2, 0
    MOV R6, 16
.一位:
    ADD P0, P0          ; 被除数左移，最高位进入余数
    ADC R4, R4
    ADC R5, R5
    JC  .够减
    CMP P2, P1
    JC  .不够
.够减:
    SUB P2, P1
    INC R0
.不够:
    DJNZ R6, .一位
    RET`,
    大左移: `
; —— 内置：P0 左移 P1 位 ——
lib_大左移:
    CMP P1, 16
    JNC .清零
    TST R2, 255
    JZ  .完
.一位:
    ADD P0, P0
    DJNZ R2, .一位
.完:
    RET
.清零:
    MOV P0, 0
    RET`,
    大右移: `
; —— 内置：P0 右移 P1 位 ——
lib_大右移:
    CMP P1, 16
    JNC .清零
    TST R2, 255
    JZ  .完
.一位:
    SHR R0, 1
    TST R1, 1
    JZ  .没有
    OR  R0, 0x80
.没有:
    SHR R1, 1
    DJNZ R2, .一位
.完:
    RET
.清零:
    MOV P0, 0
    RET`,
    地图: `
; —— 内置：P1 = 地图中第 R0 列、第 R1 行的地址 ——
lib_地图:
    AND R0, 31
    AND R1, 31
    MOV R2, R1
    SHL R2, 5
    OR  R2, R0
    MOV R3, R1
    SHR R3, 3
    ADD P1, MAP
    RET`,
  };
  for (const k of used) lib[k].split('\n').forEach(raw);

  raw('');
  const declare = (id: string, name: string, big: boolean) => {
    raw(`.var ${id}${big ? ', 2' : ''}`);
    names.set(id, name);
    if (big) wide.add(id);
  };
  for (const g of globals) declare(`v_${g}`, g, wides.has(g));
  for (const f of funcs.values()) for (const l of f.locals) declare(local(f, l), `${f.n}·${l}`, f.wides.has(l));
  for (const [n, k] of arrays) {
    const big = wideArrays.has(n);
    raw(`.var v_${n}, ${big ? k * 2 : k}`);
    names.set(`v_${n}`, n);
    if (big) wide.add(`v_${n}`);
  }
  for (const [t, n] of temps) raw(`.var ${t}${n > 1 ? `, ${n}` : ''}`);
  if (datas.size || strings.size) raw('.data');
  for (const [n, d] of datas) {
    raw(`d_${n}:`);
    for (let k = 0; k < d.items.length; k += 16) raw(`    .byte ${d.items.slice(k, k + 16).join(', ')}`);
    if (d.text) raw('    .byte 0');
  }
  for (const [s, n] of strings) raw(`${n}: .byte ${s ? `"${s.replace(/\\/g, '\\\\')}", ` : ''}0`);
  return result();
}
