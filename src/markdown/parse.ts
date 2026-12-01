/**
 * Markdown to HTML: CommonMark for what the editor writes and what people
 * commonly type (ATX and setext headings, emphasis, code spans, fenced and
 * indented code, lists with lazy continuation, block quotes, autolinks,
 * links and images with reference definitions, hard breaks, HTML blocks and
 * inline HTML), plus GFM pipe tables and strikethrough. Small on purpose:
 * no runtime dependencies, compact output (no whitespace between blocks).
 *
 * Raw HTML is passed through as written, except tags a rich column can't hold
 * (script, style and the GFM tag filter's list), which are shown as text.
 */
import { inertDocument } from '../converters/html';

export interface MdOptions {
	/** Classes for a table: the framework's, as Insert › Table gives them. */
	tableClass?: string;
	/** Also show iframes as text (code blocks off and an address that isn't allowed). */
	noFrames?: boolean;
}

interface Ctx extends MdOptions {
	refs: Record<string, { href: string; title?: string }>;
	/** Collecting reference definitions (the first pass). */
	collect: boolean;
}

/** A parsed block: its HTML, its inline HTML when it is a paragraph (tight lists), and its lines. */
interface B {
	h: string;
	p?: string;
	s: number;
	e: number;
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Block-level tags that start an HTML block (CommonMark's type 6 less those never in page content, plus media). */
export const BLOCK_TAGS =
	'address|article|aside|blockquote|caption|col|colgroup|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hgroup|hr|iframe|legend|li|main|menu|nav|ol|p|search|section|summary|table|tbody|td|tfoot|th|thead|tr|ul|video|audio|picture|svg|math|canvas|pre|script|style|textarea';

const ATTR = `(?:\\s+[a-zA-Z_:][\\w.:-]*(?:\\s*=\\s*(?:[^\\s"'=<>\`]+|'[^']*'|"[^"]*"))?)*`;
const OPEN = `<[a-zA-Z][a-zA-Z0-9-]*${ATTR}\\s*/?>`;
const CLOSE = '</[a-zA-Z][a-zA-Z0-9-]*\\s*>';
const INLINE_HTML = new RegExp(`^(?:${OPEN}|${CLOSE}|<!--[\\s\\S]*?-->)`);
const HTML1 = /^<(pre|script|style|textarea)(?:[\s>]|$)/i;
const HTML6 = new RegExp(`^</?(?:${BLOCK_TAGS})(?:[\\s/>]|$)`, 'i');
const HTML7 = new RegExp(`^(?:${OPEN}|${CLOSE})[ \\t]*$`);
const ATX = /^(#{1,6})(?:[ \t]+|$)(.*)$/;
const HR = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const FENCE = /^(`{3,}|~{3,})(.*)$/;
const ITEM = /^(?:([-+*])|(\d{1,9})([.)]))([ \t]+|$)/;
const SETEXT = /^(?:=+|-+)[ \t]*$/;
const DELIM = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const PUNCT = /[!-/:-@[-`{-~\p{P}\p{S}]/u;
const ENTITY = /^&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|[a-zA-Z][a-zA-Z\d]{1,31});/;
/** Tags a rich column can't hold (SCRIPTY, and GFM's tag filter): shown as text. */
const FILTER = /<(?=\/?(?:script|style|noscript|template|link|object|embed|title|textarea|xmp|noembed|noframes|plaintext)[\s/>])/gi;
const FRAMES = /<(?=\/?iframe[\s/>])/gi;

const filter = (html: string, ctx: Ctx) => {
	const out = html.replace(FILTER, '&lt;');
	return ctx.noFrames ? out.replace(FRAMES, '&lt;') : out;
};

let decoder: HTMLTextAreaElement | null = null;
/** An entity reference as its character, or null when it isn't one HTML knows. */
function entity(ref: string): string | null {
	decoder ??= inertDocument().createElement('textarea');
	decoder.innerHTML = ref;
	const v = decoder.value;
	return v === ref ? null : v;
}

/** Backslash escapes and entities in a link destination or title. */
function unesc(s: string): string {
	return s.replace(/\\([!-/:-@[-`{-~])|&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|[a-zA-Z][a-zA-Z\d]{1,31});/g, (m, p: string | undefined) => p ?? entity(m) ?? m);
}

const label = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Leading tabs as spaces (tab stops of 4). */
function detab(line: string): string {
	const m = /^[ \t]*/.exec(line)![0];
	if (!m.includes('\t')) return line;
	let col = 0;
	for (const ch of m) col = ch === '\t' ? col + 4 - (col % 4) : col + 1;
	return ' '.repeat(col) + line.slice(m.length);
}

const indentOf = (l: string) => /^ */.exec(l)![0].length;
const blank = (l: string) => !l.trim();

/** Whether a line (at most 3 spaces in) starts a block that can interrupt a paragraph. */
function interrupts(l: string): boolean {
	if (indentOf(l) > 3) return false;
	const s = l.trimStart();
	const m = ITEM.exec(s);
	return (
		ATX.test(s) ||
		HR.test(s) ||
		s[0] === '>' ||
		(FENCE.test(s) && !(s[0] === '`' && FENCE.exec(s)![2].includes('`'))) ||
		HTML1.test(s) ||
		s.startsWith('<!--') ||
		HTML6.test(s) ||
		(!!m && !!s.slice(m[0].length).trim() && (!m[2] || m[2] === '1'))
	);
}

/** Split a table row into its cells (on pipes that aren't escaped). */
function cells(row: string): string[] {
	let s = row.trim();
	if (s[0] === '|') s = s.slice(1);
	if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
	const out: string[] = [];
	let cur = '';
	for (let i = 0; i < s.length; i++) {
		if (s[i] === '\\' && s[i + 1] === '|') {
			cur += '|';
			i++;
		} else if (s[i] === '|') {
			out.push(cur.trim());
			cur = '';
		} else cur += s[i];
	}
	out.push(cur.trim());
	return out;
}

const tableStart = (lines: string[], i: number) => lines[i].includes('|') && i + 1 < lines.length && lines[i + 1].includes('|') && DELIM.test(lines[i + 1].trim()) && cells(lines[i]).length === cells(lines[i + 1]).length;

function blocks(lines: string[], ctx: Ctx): B[] {
	const out: B[] = [];
	const n = lines.length;
	let i = 0;
	while (i < n) {
		const line = lines[i];
		if (blank(line)) {
			i++;
			continue;
		}
		const start = i;
		const push = (h: string, p?: string, e = i) => out.push({ h, p, s: start, e });
		const ind = indentOf(line);
		const s = line.slice(ind);
		let m: RegExpExecArray | null;
		if (ind >= 4) {
			// Indented code
			const buf: string[] = [];
			while (i < n && (blank(lines[i]) || indentOf(lines[i]) >= 4)) buf.push(lines[i++].slice(4));
			while (blank(buf[buf.length - 1])) {
				buf.pop();
				i--;
			}
			push(`<pre><code>${esc(buf.join('\n'))}\n</code></pre>`);
			continue;
		}
		if ((m = FENCE.exec(s)) && !(m[1][0] === '`' && m[2].includes('`'))) {
			const fence = m[1];
			const info = unesc(m[2].trim()).split(/\s/)[0];
			const end = new RegExp(`^\\${fence[0]}{${fence.length},}[ \\t]*$`);
			const buf: string[] = [];
			for (i++; i < n; i++) {
				const l = lines[i];
				if (indentOf(l) < 4 && end.test(l.trimStart())) {
					i++;
					break;
				}
				buf.push(l.slice(Math.min(ind, indentOf(l))));
			}
			push(`<pre><code${info ? ` class="language-${esc(info)}"` : ''}>${esc(buf.map((l) => l + '\n').join(''))}</code></pre>`);
			continue;
		}
		if ((m = ATX.exec(s))) {
			i++;
			const level = m[1].length;
			push(`<h${level}>${inline(m[2].replace(/(?:^|[ \t]+)#+[ \t]*$/, '').trim(), ctx)}</h${level}>`);
			continue;
		}
		if (HR.test(s)) {
			i++;
			push('<hr>');
			continue;
		}
		if ((m = HTML1.exec(s)) || s.startsWith('<!--') || HTML6.test(s) || HTML7.test(s)) {
			const end = m ? new RegExp(`</${m[1]}>`, 'i') : s.startsWith('<!--') ? /-->/ : null;
			const buf: string[] = [];
			while (i < n) {
				const l = lines[i];
				if (!end && blank(l)) break;
				buf.push(l);
				i++;
				if (end?.test(l)) break;
			}
			push(filter(buf.join('\n'), ctx));
			continue;
		}
		if (s[0] === '>') {
			const buf: string[] = [];
			while (i < n) {
				const l = lines[i];
				const t = l.trimStart();
				if (indentOf(l) < 4 && t[0] === '>') buf.push(detab(t.slice(t[1] === ' ' ? 2 : 1)));
				else if (!blank(l) && buf.length && !blank(buf[buf.length - 1]) && !interrupts(l) && !FENCE.test(buf[buf.length - 1].trim())) buf.push(l);
				else break;
				i++;
			}
			push(`<blockquote>${blocks(buf, ctx).map((b) => b.h).join('')}</blockquote>`);
			continue;
		}
		if ((m = ITEM.exec(s)) && !HR.test(s)) {
			const ordered = !!m[2];
			const mark = m[1] ?? m[3];
			const first = Number(m[2] ?? 1);
			const items: B[][] = [];
			let loose = false;
			let gap = 0;
			while (i < n) {
				const l = lines[i];
				const li = indentOf(l);
				const t = l.slice(li);
				const im = ITEM.exec(t);
				if (li > 3 || !im || HR.test(t) || (ordered ? im[3] !== mark : im[1] !== mark)) break;
				if (gap) loose = true;
				const rest = t.slice(im[0].length);
				const sp = im[4].length;
				const w = li + im[0].length - sp + (!rest.trim() || sp > 4 ? 1 : sp);
				const buf = [detab(' '.repeat(Math.max(0, li + im[0].length - w)) + rest)];
				for (i++; i < n; i++) {
					const x = lines[i];
					if (blank(x)) {
						// An item starting with a blank line: one blank line at most
						if (buf.length === 1 && !buf[0].trim()) break;
						buf.push('');
					} else if (indentOf(x) >= w) buf.push(x.slice(w));
					else if (!blank(buf[buf.length - 1]) && !interrupts(x) && !tableStart(lines, i) && !ITEM.test(x.trimStart())) buf.push(x.trim());
					else break;
				}
				gap = 0;
				while (buf.length > 1 && blank(buf[buf.length - 1])) {
					buf.pop();
					gap++;
				}
				const bs = blocks(buf, ctx);
				if (bs.some((b, k) => k > 0 && b.s > bs[k - 1].e)) loose = true;
				items.push(bs);
			}
			const tag = ordered ? 'ol' : 'ul';
			const lis = items.map((bs) => `<li>${bs.map((b) => (loose || b.p === undefined ? b.h : b.p)).join('')}</li>`).join('');
			push(`<${tag}${ordered && first !== 1 ? ` start="${first}"` : ''}>${lis}</${tag}>`, undefined, i - gap);
			continue;
		}
		if (tableStart(lines, i)) {
			const head = cells(s);
			const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : c[0] === ':' ? 'left' : ''));
			const row = (cs: string[], tag: string, scope = '') =>
				`<tr>${align.map((a, k) => `<${tag}${scope}${a ? ` style="text-align: ${a};"` : ''}>${inline(cs[k] ?? '', ctx)}</${tag}>`).join('')}</tr>`;
			let body = '';
			for (i += 2; i < n && !blank(lines[i]) && !interrupts(lines[i]); i++) body += row(cells(lines[i]), 'td');
			const cls = ctx.tableClass ? ` class="${esc(ctx.tableClass)}"` : '';
			push(`<table${cls}><thead>${row(head, 'th', ' scope="col"')}</thead>${body ? `<tbody>${body}</tbody>` : ''}</table>`);
			continue;
		}
		// A paragraph, or a setext heading
		const buf = [s];
		let level = 0;
		for (i++; i < n; i++) {
			const l = lines[i];
			if (blank(l)) break;
			if (indentOf(l) < 4 && SETEXT.test(l.trim())) {
				level = l.trim()[0] === '=' ? 1 : 2;
				i++;
				break;
			}
			if (interrupts(l) || tableStart(lines, i)) break;
			buf.push(l.trimStart());
		}
		let text = buf.join('\n');
		// Link reference definitions at the start
		let d: RegExpExecArray | null;
		while (!level && (d = /^\[((?:[^\\[\]]|\\.){1,999})\]:[ \t]*\n?[ \t]*(<[^<>\n]*>|\S+)(?:[ \t]*\n?[ \t]*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?[ \t]*(?:\n|$)/.exec(text)) && label(d[1])) {
			const key = label(d[1]);
			if (ctx.collect && !ctx.refs[key]) ctx.refs[key] = { href: unesc(d[2].replace(/^<|>$/g, '')), title: d[3] && unesc(d[3].slice(1, -1)) };
			text = text.slice(d[0].length);
		}
		text = text.replace(/[ \t]+$/, '');
		if (level) push(`<h${level}>${inline(text, ctx)}</h${level}>`);
		else if (text) {
			const p = inline(text, ctx);
			push(`<p>${p}</p>`, p);
		}
	}
	return out;
}

/** An inline node: HTML made already (t 0), or a run of emphasis delimiters (t 1). */
type N = { t: 0; v: string } | { t: 1; c: string; n: number; s: number; o: boolean; cl: boolean };

const render = (nodes: N[]) => nodes.map((x) => (x.t ? esc(x.c.repeat(x.n)) : x.v)).join('');

/** CommonMark's "process emphasis": match delimiter runs into em, strong and del. */
function emphasis(nodes: N[]): void {
	for (let c = 0; c < nodes.length; c++) {
		const cl = nodes[c];
		if (!cl.t || !cl.cl) continue;
		let o = c - 1;
		for (; o >= 0; o--) {
			const x = nodes[o];
			if (x.t && x.c === cl.c && x.o && x.n > 0 && (cl.c === '~' ? x.n === cl.n : !((x.cl || cl.o) && (x.s + cl.s) % 3 === 0 && (x.s % 3 !== 0 || cl.s % 3 !== 0)))) break;
		}
		if (o < 0) continue;
		const op = nodes[o] as Extract<N, { t: 1 }>;
		const use = cl.c === '~' ? cl.n : op.n >= 2 && cl.n >= 2 ? 2 : 1;
		const tag = cl.c === '~' ? 'del' : use === 2 ? 'strong' : 'em';
		op.n -= use;
		cl.n -= use;
		const inner = nodes.splice(o + 1, c - o - 1);
		nodes.splice(o + 1, 0, { t: 0, v: `<${tag}>${render(inner)}</${tag}>` });
		let ci = o + 2;
		if (!op.n) {
			nodes.splice(o, 1);
			ci--;
		}
		if (!cl.n) nodes.splice(ci, 1);
		c = ci - 1;
	}
}

const PLAIN = /[^\\`<&*_~[\]!\n]+/y;
const LINK_TAIL = /^\([ \t]*\n?[ \t]*(?:<((?:[^<>\n\\]|\\.)*)>|((?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))*))(?:[ \t]*\n?[ \t]*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^()\\]|\\.)*\)))?[ \t]*\n?[ \t]*\)/;
const AUTOLINK = /^<([a-zA-Z][a-zA-Z\d+.-]{1,31}:[^\s<>]*)>/;
const EMAIL = /^<([\w.!#$%&'*+/=?^`{|}~-]+@[a-zA-Z\d](?:[a-zA-Z\d-]{0,61}[a-zA-Z\d])?(?:\.[a-zA-Z\d](?:[a-zA-Z\d-]{0,61}[a-zA-Z\d])?)*)>/;

/** Inline Markdown to HTML. */
function inline(src: string, ctx: Ctx): string {
	if (ctx.collect) return '';
	const nodes: N[] = [];
	const brs: Array<{ i: number; img: boolean; active: boolean; pos: number }> = [];
	let text = '';
	let pos = 0;
	const flush = () => {
		if (text) nodes.push({ t: 0, v: esc(text) });
		text = '';
	};
	const html = (v: string) => {
		flush();
		nodes.push({ t: 0, v });
	};
	while (pos < src.length) {
		const ch = src[pos];
		const rest = ch === '<' || ch === '&' ? src.slice(pos, pos + 2000) : '';
		let m: RegExpExecArray | null;
		if (ch === '\\') {
			const nx = src[pos + 1];
			if (nx === '\n') {
				html('<br>');
				pos += 2;
				while (src[pos] === ' ') pos++;
			} else if (nx && ASCII_PUNCT.test(nx)) {
				text += nx;
				pos += 2;
			} else {
				text += ch;
				pos++;
			}
		} else if (ch === '`') {
			let n = 1;
			while (src[pos + n] === '`') n++;
			// The closing run: exactly as many backticks
			const re = /`+/g;
			re.lastIndex = pos + n;
			let close: RegExpExecArray | null;
			while ((close = re.exec(src)) && close[0].length !== n);
			if (close) {
				let code = src.slice(pos + n, close.index).replace(/\n/g, ' ');
				if (/^ [\s\S]* $/.test(code) && code.trim()) code = code.slice(1, -1);
				html(`<code>${esc(code)}</code>`);
				pos = close.index + n;
			} else {
				text += '`'.repeat(n);
				pos += n;
			}
		} else if (ch === '<') {
			if ((m = AUTOLINK.exec(rest))) html(`<a href="${esc(m[1])}">${esc(m[1])}</a>`);
			else if ((m = EMAIL.exec(rest))) html(`<a href="mailto:${esc(m[1])}">${esc(m[1])}</a>`);
			else if ((m = INLINE_HTML.exec(rest))) html(filter(m[0], ctx));
			else text += ch;
			pos += m ? m[0].length : 1;
		} else if (ch === '&') {
			const e = (m = ENTITY.exec(rest)) && entity(m[0]);
			text += e ?? ch;
			pos += e ? m![0].length : 1;
		} else if (ch === '*' || ch === '_' || ch === '~') {
			let n = 1;
			while (src[pos + n] === ch) n++;
			const before = pos ? src[pos - 1] : ' ';
			const after = src[pos + n] ?? ' ';
			const bw = /\s/.test(before);
			const aw = /\s/.test(after);
			const bp = PUNCT.test(before);
			const ap = PUNCT.test(after);
			const left = !aw && (!ap || bw || bp);
			const right = !bw && (!bp || aw || ap);
			let o = left;
			let c = right;
			if (ch === '_') {
				o = left && (!right || bp);
				c = right && (!left || ap);
			}
			if (ch === '~' && n > 2) o = c = false;
			flush();
			nodes.push({ t: 1, c: ch, n, s: n, o, cl: c });
			pos += n;
		} else if (ch === '[' || (ch === '!' && src[pos + 1] === '[')) {
			const img = ch === '!';
			flush();
			brs.push({ i: nodes.length, img, active: true, pos: pos + (img ? 2 : 1) });
			nodes.push({ t: 0, v: img ? '![' : '[' });
			pos += img ? 2 : 1;
		} else if (ch === ']') {
			const b = brs.pop();
			let dest: { href: string; title?: string } | undefined;
			let end = pos + 1;
			if (b?.active) {
				const after = src.slice(pos + 1, pos + 2001);
				if ((m = LINK_TAIL.exec(after))) {
					dest = { href: unesc(m[1] ?? m[2] ?? ''), title: m[3] && unesc(m[3].slice(1, -1)) };
					end += m[0].length;
				} else if ((m = /^\[((?:[^\\[\]]|\\.){0,999})\]/.exec(after))) {
					dest = ctx.refs[label(m[1] || src.slice(b.pos, pos))];
					if (dest) end += m[0].length;
				} else dest = ctx.refs[label(src.slice(b.pos, pos))];
			}
			if (!b || !dest) {
				text += ch;
				pos++;
				continue;
			}
			flush();
			const inner = nodes.splice(b.i);
			inner.shift();
			emphasis(inner);
			const content = render(inner);
			const title = dest.title ? ` title="${esc(dest.title)}"` : '';
			if (b.img) html(`<img src="${esc(dest.href)}" alt="${content.replace(/<[^>]*>/g, '')}"${title}>`);
			else {
				html(`<a href="${esc(dest.href)}"${title}>${content}</a>`);
				// No links in links
				for (const x of brs) if (!x.img) x.active = false;
			}
			pos = end;
		} else if (ch === '\n') {
			const hard = / {2,}$/.test(text);
			text = text.replace(/ +$/, '');
			if (hard) html('<br>');
			else text += '\n';
			pos++;
			while (src[pos] === ' ') pos++;
		} else {
			PLAIN.lastIndex = pos;
			m = PLAIN.exec(src);
			const t = m ? m[0] : ch;
			text += t;
			pos += t.length;
		}
	}
	flush();
	emphasis(nodes);
	return render(nodes);
}

/** Markdown to HTML (compact: no whitespace between blocks). */
export function markdownToHtml(md: string, opts: MdOptions = {}): string {
	const lines = md.replace(/\r\n?/g, '\n').replace(/\0/g, '�').split('\n').map(detab);
	const ctx: Ctx = { ...opts, refs: Object.create(null), collect: true };
	blocks(lines, ctx);
	ctx.collect = false;
	return blocks(lines, ctx)
		.map((b) => b.h)
		.join('');
}
