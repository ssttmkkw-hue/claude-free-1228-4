/** 极简 DOM 工具 */
type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...kids: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'html') el.innerHTML = String(v);
    else if (k in el && k !== 'list' && typeof v !== 'string') (el as unknown as Props)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of kids.flat()) if (c) el.append(c);
  return el;
}

export function toast(msg: string, bad = false) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast' + (bad ? ' bad' : ''), role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), bad ? 5000 : 2400);
}

export function download(name: string, data: BlobPart, type = 'application/json') {
  const a = h('a', { href: URL.createObjectURL(new Blob([data], { type })), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** 简易 Markdown：标题、段落、列表、代码块、表格、粗体、行内代码 */
export function md(src: string): string {
  const inline = (s: string) =>
    s.split(/(`[^`]+`)/).map((p) => (p.length > 1 && p[0] === '`' ? `<code>${esc(p.slice(1, -1))}</code>` : esc(p).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'))).join('');
  const out: string[] = [];
  const lines = src.trim().split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m: RegExpExecArray | null;
    if (!l.trim()) continue;
    if (l.startsWith('```')) {
      const buf: string[] = [];
      while (++i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i]);
      out.push(`<pre>${esc(buf.join('\n'))}</pre>`);
    } else if ((m = /^(#{1,4}) (.*)/.exec(l))) {
      const id = m[2].replace(/\s/g, '');
      out.push(`<h${m[1].length} id="sec-${esc(id)}">${inline(m[2])}</h${m[1].length}>`);
    } else if (/^- /.test(l)) {
      const buf = [l.slice(2)];
      while (i + 1 < lines.length && /^- /.test(lines[i + 1])) buf.push(lines[++i].slice(2));
      out.push(`<ul>${buf.map((b) => `<li>${inline(b)}</li>`).join('')}</ul>`);
    } else if (l.startsWith('|')) {
      const rows = [l];
      while (i + 1 < lines.length && lines[i + 1].startsWith('|')) rows.push(lines[++i]);
      const cells = (r: string) => r.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => inline(c.trim().replace(/\\\|/g, '|')));
      const [head, , ...body] = rows;
      out.push(`<div class="scroll"><table><thead><tr>${cells(head).map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else {
      const buf = [l];
      while (i + 1 < lines.length && lines[i + 1].trim() && !/^(- |#|\||```)/.test(lines[i + 1])) buf.push(lines[++i]);
      out.push(`<p>${inline(buf.join(''))}</p>`);
    }
  }
  return out.join('\n');
}
