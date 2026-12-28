/** 代码编辑器：CodeMirror 6 + 自定义高亮、悬停说明、补全、断点栏 */
import { EditorState, Compartment, RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, drawSelection, gutter, highlightActiveLine, highlightActiveLineGutter, hoverTooltip, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { HighlightStyle, StreamLanguage, bracketMatching, indentOnInput, syntaxHighlighting, type StreamParser } from '@codemirror/language';
import { defaultKeymap, history, historyKeymap, indentWithTab, toggleComment } from '@codemirror/commands';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionSource } from '@codemirror/autocomplete';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import { ALIASES, BY_MN, MN_INFO, MNEMONICS, formText } from '../core/isa';
import { HW, HW_BY_NAME } from '../core/hw';
import { hex } from '../core/cpu';
import { app } from './app';
import { h } from './dom';

const MN = new Set([...MNEMONICS, ...Object.keys(ALIASES)]);
const REG = /^(R[0-7]|P[0-3])$/i;

const asmParser: StreamParser<object> = {
  startState: () => ({}),
  token(s) {
    if (s.eatSpace()) return null;
    const c = s.peek()!;
    if (c === ';' || c === '；') { s.skipToEnd(); return 'comment'; }
    if (s.match(/^["“][^"”]*["”]?/) || s.match(/^'(\\.|[^'])'/)) return 'string';
    if (s.match(/^(0x[\da-f_]+|\$[\da-f]+|0b[01_]+|\d[\d_]*)/i)) return 'number';
    if (s.match(/^\.?[\p{L}_][\p{L}\p{N}_]*(?=\s*[:：])/u)) return 'labelName';
    if (s.match(/^\.[a-z]+\b/i)) return 'meta';
    if (s.match(/^\.[\p{L}_][\p{L}\p{N}_]*/u)) return 'labelName';
    const m = s.match(/^[\p{L}_][\p{L}\p{N}_]*/u) as RegExpMatchArray | null;
    if (m) {
      if (REG.test(m[0])) return 'atom';
      if (MN.has(m[0].toUpperCase())) return 'keyword';
      if (HW_BY_NAME.has(m[0])) return 'standard';
      return 'variableName';
    }
    s.next();
    return null;
  },
  languageData: { commentTokens: { line: ';' } },
  tokenTable: { standard: t.standard(t.variableName) },
};

const colors = HighlightStyle.define([
  { tag: t.comment, color: '#8d7f70', fontStyle: 'normal' },
  { tag: t.keyword, color: '#8a2f1f', fontWeight: '600' },
  { tag: t.atom, color: '#1f5f8b' },
  { tag: t.number, color: '#4a6b1f' },
  { tag: t.string, color: '#9a5a00' },
  { tag: t.meta, color: '#6b3f8f' },
  { tag: t.labelName, color: '#6b3f8f', fontWeight: '600' },
  { tag: t.standard(t.variableName), color: '#0e6b60' },
  { tag: t.function(t.variableName), color: '#1f5f8b' },
  { tag: t.variableName, color: '#2b2320' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '14px', backgroundColor: 'var(--paper)' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6' },
  '.cm-gutters': { backgroundColor: 'var(--paper-2)', color: '#a08f7c', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(200, 160, 90, .12)' },
  '.cm-activeLineGutter': { backgroundColor: 'rgba(200, 160, 90, .25)' },
  '.cm-content': { caretColor: '#2b2320' },
  '&.cm-focused': { outline: 'none' },
  '.cm-pc': { backgroundColor: '#fbe08a !important' },
  '.cm-bp-gutter': { width: '16px', cursor: 'pointer' },
  '.cm-bp-gutter .cm-gutterElement': { padding: '0 3px' },
  '.cm-tooltip': { border: '1px solid var(--line-2)', backgroundColor: '#fffdf7', borderRadius: '6px', boxShadow: '0 6px 20px rgba(60,40,20,.16)' },
});

// —— 断点：跟着文字一起移动 ——
class Dot extends GutterMarker {
  toDOM() {
    return h('span', { class: 'bp-dot' });
  }
}
const dot = new Dot();
const toggleBp = StateEffect.define<number>();
const bpField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(toggleBp)) {
        let has = false;
        set.between(e.value, e.value, () => { has = true; });
        set = has ? set.update({ filter: (f) => f !== e.value }) : set.update({ add: [dot.range(e.value)] });
      }
    return set;
  },
});

// —— 当前执行行 ——
const setPc = StateEffect.define<number | null>();
const pcLine = Decoration.line({ class: 'cm-pc' });
const pcField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(d, tr) {
    d = d.map(tr.changes);
    for (const e of tr.effects) if (e.is(setPc)) d = e.value === null || e.value > tr.state.doc.lines ? Decoration.none : Decoration.set([pcLine.range(tr.state.doc.line(e.value).from)]);
    return d;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** 某个单词的说明，编辑器悬停与补全共用 */
export function explainWord(word: string): HTMLElement | null {
  const up = word.toUpperCase();
  const mn = ALIASES[up] ?? up;
  const info = MN_INFO[mn];
  if (info) {
    const forms = BY_MN.get(mn)!;
    return h('div', { class: 'tip' },
      h('div', { class: 'tip-title' }, h('b', null, up), ' ' + info.title),
      h('p', null, info.desc),
      h('div', { class: 'tip-forms' }, forms.map((f) => h('div', null, h('code', null, formText(f)), h('span', null, `${f.cycles} 周期`)))),
      h('div', { class: 'tip-foot' }, `标志位：${info.flags}`));
  }
  if (REG.test(up)) {
    const { cpu } = app.machine;
    const n = +up[1];
    const v = up[0] === 'R' ? cpu.r[n] : cpu.pair(n);
    return h('div', { class: 'tip' }, h('div', { class: 'tip-title' }, h('b', null, up), up[0] === 'R' ? ' 8 位寄存器' : ` 寄存器对 = R${n * 2 + 1}:R${n * 2}`), h('p', null, `当前值：${v}（0x${hex(v, up[0] === 'R' ? 2 : 4)}）`));
  }
  const hw = HW_BY_NAME.get(word);
  if (hw) return h('div', { class: 'tip' }, h('div', { class: 'tip-title' }, h('b', null, word), ` ${hw.group}`), h('p', null, hw.desc), h('div', { class: 'tip-foot' }, `值：${hw.value > 255 ? '0x' + hex(hw.value, 4) : hw.value}`));
  const sym = app.build.symbols.get(word);
  if (sym) {
    const kids = [h('div', { class: 'tip-title' }, h('b', null, word), { label: ' 标签', const: ' 常量', var: ' 变量' }[sym.kind]), h('p', null, sym.kind === 'const' ? `值：${sym.value}` : `地址：0x${hex(sym.value, 4)}，定义在第 ${sym.line} 行`)];
    if (sym.kind === 'var') kids.push(h('div', { class: 'tip-foot' }, `内存中的值：${app.machine.mem[sym.value]}`));
    return h('div', { class: 'tip' }, kids);
  }
  return null;
}

const hover = hoverTooltip((view, pos) => {
  const { from, to, text } = view.state.doc.lineAt(pos);
  let a = pos - from, b = pos - from;
  const w = /[\p{L}\p{N}_]/u;
  while (a > 0 && w.test(text[a - 1])) a--;
  while (b < to - from && w.test(text[b])) b++;
  if (a === b) return null;
  const cm = text.search(app.cart.lang === 'dou' ? /\/\/|#/ : /[;；]/);
  if (cm >= 0 && cm <= a) return null;
  const dom = explainers[app.cart.lang](text.slice(a, b));
  return dom && { pos: from + a, end: from + b, above: true, create: () => ({ dom }) };
}, { hoverTime: 250 });

const asmComplete: CompletionSource = (c) => {
  const w = c.matchBefore(/[\p{L}_][\p{L}\p{N}_]*/u);
  if (!w || (w.from === w.to && !c.explicit)) return null;
  const before = c.state.doc.lineAt(w.from).text.slice(0, w.from - c.state.doc.lineAt(w.from).from);
  if (/[;；]/.test(before)) return null;
  const start = /^\s*(\.?[\p{L}\p{N}_]+[:：]\s*)?$/u.test(before);
  const lower = /^[a-z]/.test(w.text);
  return {
    from: w.from,
    options: start
      ? MNEMONICS.map((m) => ({ label: lower ? m.toLowerCase() : m, detail: MN_INFO[m].title, type: 'keyword', info: () => explainWord(m) }))
      : [
          ...[...app.build.symbols.values()].filter((s) => !s.name.includes('.')).map((s) => ({ label: s.name, detail: s.kind === 'const' ? String(s.value) : '', type: 'variable', boost: 1 })),
          ...HW.map((x) => ({ label: x.name, detail: x.desc.slice(0, 22), type: 'constant' })),
        ],
  };
};

/** 各语言的编辑支持；豆语模块会在此登记 */
export const languages: Record<'asm' | 'dou', Extension> = {
  asm: [StreamLanguage.define(asmParser), EditorState.languageData.of(() => [{ autocomplete: asmComplete }])],
  dou: [],
};
export const explainers: Record<'asm' | 'dou', (w: string) => HTMLElement | null> = { asm: explainWord, dou: () => null };

export class CodeEditor {
  view: EditorView;
  private lang = new Compartment();
  private silent = false;

  constructor(parent: HTMLElement) {
    this.view = new EditorView({ parent, state: this.makeState('') });
    app.breakLines = () => {
      const out: number[] = [];
      const { state } = this.view;
      state.field(bpField).between(0, state.doc.length, (from) => { out.push(state.doc.lineAt(from).number); });
      return out;
    };
    app.on('cart', () => {
      this.silent = true;
      this.view.setState(this.makeState(app.cart.source));
      this.silent = false;
    });
    app.on('build', () => this.showErrors());
    app.on('stop', () => this.showPc(true));
    app.on('run', () => { if (app.running) this.view.dispatch({ effects: setPc.of(null) }); });
  }

  private makeState(doc: string) {
    const bpToggle = (view: EditorView, pos: number) => {
      view.dispatch({ effects: toggleBp.of(view.state.doc.lineAt(pos).from) });
      app.syncBreakpoints();
      app.emit('build');
      return true;
    };
    return EditorState.create({
      doc,
      extensions: [
        bpField, pcField,
        gutter({
          class: 'cm-bp-gutter', markers: (v) => v.state.field(bpField), initialSpacer: () => dot,
          domEventHandlers: { mousedown: (v, l) => bpToggle(v, l.from) },
        }),
        lineNumbers({ domEventHandlers: { mousedown: (v, l) => bpToggle(v, l.from) } }),
        lintGutter(), history(), drawSelection(), indentOnInput(), bracketMatching(), closeBrackets(), highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(),
        syntaxHighlighting(colors), this.lang.of(languages[app.cart.lang]), autocompletion({ icons: false }), hover, theme,
        EditorState.tabSize.of(4),
        EditorState.phrases.of({ Find: '查找', Replace: '替换', next: '下一个', previous: '上一个', all: '全选', 'match case': '区分大小写', 'by word': '整词', regexp: '正则', replace: '替换', 'replace all': '全部替换', close: '关闭' }),
        EditorView.contentAttributes.of({ 'aria-label': '代码编辑器' }),
        keymap.of([
          { key: 'F9', run: (v) => bpToggle(v, v.state.selection.main.head) },
          { key: 'Mod-/', run: toggleComment },
          ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, indentWithTab,
        ]),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged || this.silent) return;
          app.cart.source = u.state.doc.toString();
          app.touch(true);
        }),
      ],
    });
  }

  private showErrors() {
    const { doc } = this.view.state;
    this.view.dispatch(setDiagnostics(this.view.state, app.build.errors.filter((e) => e.line <= doc.lines).map((e) => {
      const l = doc.line(e.line);
      const from = Math.min(l.from + e.col, l.to);
      return { from, to: Math.min(from + e.len, l.to), severity: 'error' as const, message: e.msg };
    })));
  }

  /** 高亮 PC 所在的行 */
  showPc(scroll = false) {
    const line = app.started && !app.running ? app.loaded.addrLine.get(app.machine.cpu.pc) : undefined;
    const ok = line !== undefined && line <= this.view.state.doc.lines;
    const effects: StateEffect<unknown>[] = [setPc.of(ok ? line : null)];
    if (ok && scroll) effects.push(EditorView.scrollIntoView(this.view.state.doc.line(line).from, { y: 'nearest', yMargin: 60 }));
    this.view.dispatch({ effects });
  }

  goto(line: number, col = 0) {
    const l = this.view.state.doc.line(Math.min(line, this.view.state.doc.lines));
    const pos = Math.min(l.from + col, l.to);
    this.view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    this.view.focus();
  }
}
