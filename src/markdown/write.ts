/**
 * HTML to Markdown, for a Markdown column. What CommonMark (with GFM tables
 * and strikethrough) can say is written as Markdown; anything else stays as
 * HTML inside the Markdown, exactly as written: elements with a class,
 * style, id or other attributes, underline, sub and superscript, embeds,
 * figures, tables Markdown can't express.
 *
 * Each block is checked by turning its Markdown back into HTML: one that
 * wouldn't come back the same (allowing `<b>` for `<strong>` and the like)
 * is written as HTML instead, so text always round-trips.
 */
import { fragment, sameTokens, tokens } from '../converters/html';
import { BLOCK_TAGS, esc, markdownToHtml, type MdOptions } from './parse';

const BLOCK = new RegExp(`^(?:${BLOCK_TAGS})$`);
const MARKS: Record<string, string> = { b: 'strong', i: 'em', s: 'del', strike: 'del' };
const MARK_TAGS = /^(strong|em|del)$/;
const PUNCT = /[!-/:-@[-`{-~\p{P}\p{S}]/u;
const VOID = /^(area|br|col|embed|hr|img|input|source|track|wbr)$/;

interface W extends MdOptions {
	/** In a table cell: one line, pipes escaped. */
	cell?: boolean;
}

const isEl = (n: Node): n is Element => n.nodeType === 1;
const tag = (n: Node) => (isEl(n) ? n.localName : '');
/** Attributes other than `allowed`. */
const extra = (el: Element, ...allowed: string[]) => Array.from(el.attributes).some((a) => !allowed.includes(a.name));

/* ------------------------------------------------------------ checking */

/** An element's HTML in a form that ignores what doesn't matter: b/strong, whitespace, a trailing <br>. */
function canon(n: Node): string {
	if (n.nodeType === 3) return esc(n.textContent ?? '');
	if (n.nodeType === 8) return `<!--${(n as Comment).data}-->`;
	if (!isEl(n)) return '';
	const t = MARKS[n.localName] ?? n.localName;
	const attrs = Array.from(n.attributes)
		.filter((a) => !(t === 'th' && a.name === 'scope'))
		.map((a) => ` ${a.name}="${esc(a.name === 'style' ? a.value.replace(/\s|;$/g, '') : a.value)}"`)
		.sort()
		.join('');
	const kids = Array.from(n.childNodes);
	if (kids.length && tag(kids[kids.length - 1]) === 'br') kids.pop();
	const inner = kids.map(canon).join('');
	if (MARK_TAGS.test(t) && !inner.trim()) return inner;
	return `<${t}${attrs}>${inner}</${t}>`;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').replace(/ ?(<[^>]*>) ?/g, '$1').trim();

/** Whether Markdown gives back these nodes. */
function same(nodes: Node[], md: string, w: W): boolean {
	const back = fragment(markdownToHtml(md, w));
	return squash(nodes.map(canon).join('')) === squash(Array.from(back.childNodes).map(canon).join(''));
}

/* ------------------------------------------------------------- inline */

/** Text with Markdown's special characters escaped. */
function text(s: string, w: W): string {
	return s
		.replace(/[\n\r]/g, ' ')
		// (An underscore inside a word is never emphasis)
		.replace(/[\\`*[\]~_|]|<(?=[a-zA-Z/!?])|&(?=#?[a-zA-Z\d]+;)/g, (c, i: number, all: string) =>
			(c === '|' && !w.cell) || (c === '_' && /[a-zA-Z\d]/.test(all[i - 1] ?? '') && /[a-zA-Z\d]/.test(all[i + 1] ?? '')) ? c : '\\' + c,
		)
		.replace(/\u00a0/g, '&nbsp;');
}

/** The first character after a node, as far as its siblings tell. */
function nextChar(n: Node): string {
	for (let x = n.nextSibling; x; x = x.nextSibling) {
		const t = x.textContent;
		if (t) return t[0];
		if (tag(x) === 'br' || tag(x) === 'img') return ' ';
	}
	return '';
}

const okEdge = (inside: string, outside: string) => !PUNCT.test(inside) || !outside || /\s/.test(outside) || PUNCT.test(outside);

/** Strong, em or del as delimiters when they'd parse back, else as their tags around Markdown. */
function mark(el: Element, md: string, before: string, w: W): string {
	const core = md.trim();
	if (!core) return md;
	const lead = md.slice(0, md.indexOf(core[0]));
	const trail = md.slice(lead.length + core.length);
	const after = trail ? ' ' : nextChar(el);
	const prev = lead ? ' ' : before;
	const t = MARKS[el.localName] ?? el.localName;
	let d = t === 'strong' ? '**' : t === 'em' ? '*' : '~~';
	// A mark beside the same delimiter (em at the edge of strong): underscores, outside words
	if (d[0] === '*' && (/^\*|\*$/.test(core) || prev === '*')) d = /[\w]/.test(prev) || /[\w]/.test(after) ? '' : d.replace(/\*/g, '_');
	if (!d || !okEdge(core[0], prev) || !okEdge(core[core.length - 1], after)) return `${lead}<${t}>${core}</${t}>${trail}`;
	return lead + d + core + d + trail;
}

/** An element as its own tags around its content in Markdown (inline HTML). */
function asTags(el: Element, inner: string): string {
	const open = `<${el.localName}${Array.from(el.attributes)
		.map((a) => ` ${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`)
		.join('')}>`;
	return VOID.test(el.localName) ? open : `${open}${inner}</${el.localName}>`;
}

/** A link destination: <...> when it has spaces, escaped parentheses otherwise. */
function dest(url: string): string | null {
	if (/[<>\n]/.test(url)) return null;
	const e = url.replace(/[\\()]|&(?=#?[a-zA-Z\d]+;)/g, '\\$&');
	return !url || /\s/.test(url) ? `<${url.replace(/\\/g, '\\\\')}>` : e;
}

const title = (t: string | null) => (t ? ` "${t.replace(/["\\]|&(?=#?[a-zA-Z\d]+;)/g, '\\$&')}"` : '');

function inline(nodes: Node[], w: W): string {
	let out = '';
	for (const n of nodes) {
		if (n.nodeType === 3) {
			out += text(n.textContent ?? '', w);
			continue;
		}
		if (!isEl(n)) {
			if (n.nodeType === 8) out += `<!--${(n as Comment).data}-->`;
			continue;
		}
		const t = n.localName;
		const inner = () => inline(Array.from(n.childNodes), w);
		if (t === 'br' && !n.attributes.length) out += w.cell ? '<br>' : '\\\n';
		else if (/^(strong|b|em|i|del|s|strike)$/.test(t) && !n.attributes.length) out += mark(n, inner(), out.slice(-1), w);
		else if (t === 'code' && !n.attributes.length && !n.children.length && n.textContent) {
			const s = n.textContent;
			const fence = '`'.repeat(Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length)) + 1);
			const pad = /^`|`$/.test(s) || (/^ [\s\S]* $/.test(s) && s.trim()) ? ' ' : '';
			out += fence + pad + s.replace(/\n/g, ' ') + pad + fence;
		} else if (t === 'a' && n.hasAttribute('href') && !extra(n, 'href', 'title')) {
			const href = n.getAttribute('href')!;
			const d = dest(href);
			const body = inner();
			if (!n.hasAttribute('title') && n.textContent === href && /^[a-z][a-z\d+.-]{1,31}:[^\s<>]*$/i.test(href) && n.childNodes.length === 1) out += `<${href}>`;
			else out += d === null ? asTags(n, body) : `[${body}](${d}${title(n.getAttribute('title'))})`;
		} else if (t === 'img' && n.hasAttribute('src') && !extra(n, 'src', 'alt', 'title')) {
			const d = dest(n.getAttribute('src')!);
			out += d === null ? asTags(n, '') : `![${text(n.getAttribute('alt') ?? '', w)}](${d}${title(n.getAttribute('title'))})`;
		} else out += asTags(n, inner());
	}
	return out;
}

/** A Markdown link (the link dialog in a Markdown column). */
export function markdownLink(label: string, href: string, t: string): string {
	return `[${text(label, {})}](${dest(href.replace(/[<>\n]/g, encodeURIComponent))}${title(t)})`;
}

/* ------------------------------------------------------------- blocks */

/** Characters at the start of a line that would start a block. */
const lineStarts = (md: string) =>
	md.replace(/(^|\n)([ \t]*)(#{1,6}(?=[ \t]|$)|[-+](?=[ \t]|$)|-+(?=[ \t]*(?:\n|$))|=+(?=[ \t]*(?:\n|$))|>|\d{1,9}(?=[.)](?:[ \t]|$)))/g, (_m, a: string, sp: string, t: string) =>
		a + sp + (/\d/.test(t[0]) ? t + '\\' : '\\' + t),
	);

/** A paragraph's text (a <br> that ends it shows nothing, and Markdown can't say it). */
const para = (nodes: Node[], w: W) => lineStarts(inline(trimBr(nodes), w).trim());

function trimBr(nodes: Node[]): Node[] {
	let end = nodes.length;
	while (end && (tag(nodes[end - 1]) === 'br' || (nodes[end - 1].nodeType === 3 && !nodes[end - 1].textContent!.trim()))) end--;
	return nodes.slice(0, end);
}

const indent = (md: string, by: string, first = by) => md.split('\n').map((l, i) => (l ? (i ? by : first) + l : l)).join('\n');

/** A list item's content: tight (text and blocks one after another) or loose (blocks a line apart). */
function item(li: Element, w: W): { md: string; loose: boolean } {
	const parts: string[] = [];
	let run: Node[] = [];
	let loose = false;
	const end = () => {
		if (run.some((n) => n.nodeType !== 3 || n.textContent!.trim())) parts.push(para(run, w));
		run = [];
	};
	for (const n of Array.from(li.childNodes)) {
		if (isEl(n) && BLOCK.test(n.localName)) {
			end();
			if (n.localName === 'p') loose = true;
			parts.push(blocks([n], w));
		} else run.push(n);
	}
	end();
	return { md: parts.join(loose ? '\n\n' : '\n'), loose };
}

function list(el: Element, w: W, prev: string): string | null {
	const ordered = el.localName === 'ol';
	if (extra(el, ...(ordered ? ['start'] : []))) return null;
	const start = Number(el.getAttribute('start') ?? 1);
	if (!Number.isInteger(start) || start < 0 || start > 999999999) return null;
	const lis: string[] = [];
	let loose = false;
	let i = start;
	// A list straight after a list of the same kind: the other marker, or they'd be one list
	const ch = ordered ? (prev === '.' ? ')' : '.') : prev === '-' ? '*' : '-';
	for (const n of Array.from(el.childNodes)) {
		if (n.nodeType === 3 && !n.textContent!.trim()) continue;
		if (tag(n) !== 'li' || (n as Element).attributes.length) return null;
		const it = item(n as Element, w);
		loose ||= it.loose;
		const marker = ordered ? `${i++}${ch}` : ch;
		lis.push(it.md ? indent(it.md, ' '.repeat(marker.length + 1), marker + ' ') : marker);
	}
	return lis.join(loose ? '\n\n' : '\n');
}

const ALIGN = /^text-align:\s*(left|center|right);?$/;

function table(el: Element, w: W): string | null {
	if (extra(el, 'class') || (el.hasAttribute('class') && !sameTokens(tokens(el.getAttribute('class')), tokens(w.tableClass)))) return null;
	const rows: Element[][] = [];
	let head = 0;
	for (const sec of Array.from(el.children)) {
		if (!/^(thead|tbody)$/.test(sec.localName) || sec.attributes.length || (sec.localName === 'thead' && (rows.length || sec.children.length !== 1))) return null;
		for (const tr of Array.from(sec.children)) {
			if (tr.localName !== 'tr' || tr.attributes.length) return null;
			rows.push(Array.from(tr.children));
		}
		if (sec.localName === 'thead') head = 1;
	}
	if (!head || !rows.length) return null;
	const width = rows[0].length;
	const align: string[] = [];
	const lines: string[] = [];
	for (const [r, row] of rows.entries()) {
		if (row.length !== width) return null;
		const cs: string[] = [];
		for (const [k, c] of row.entries()) {
			const style = c.getAttribute('style');
			const a = style ? ALIGN.exec(style.trim())?.[1] : '';
			if (a === undefined || c.localName !== (r ? 'td' : 'th') || extra(c, 'style', ...(r ? [] : ['scope'])) || (!r && c.hasAttribute('scope') && c.getAttribute('scope') !== 'col')) return null;
			if (!r) align[k] = a;
			else if (align[k] !== a) return null;
			if (Array.from(c.children).some((x) => BLOCK.test(x.localName))) return null;
			cs.push(inline(trimBr(Array.from(c.childNodes)), { ...w, cell: true }).trim());
		}
		lines.push(`| ${cs.join(' | ')} |`);
		if (!r) lines.push(`| ${align.map((a) => (a === 'center' ? ':---:' : a === 'right' ? '---:' : a === 'left' ? ':---' : '---')).join(' | ')} |`);
	}
	return lines.join('\n');
}

/** One block element as Markdown, or null when Markdown can't say it. */
function block(el: Element, w: W, prev: string): string | null {
	const t = el.localName;
	const bare = !el.attributes.length;
	if (t === 'p' && bare) return para(Array.from(el.childNodes), w);
	if (/^h[1-6]$/.test(t) && bare) {
		const md = inline(Array.from(el.childNodes), w).trim();
		return md.includes('\n') ? null : `${'#'.repeat(Number(t[1]))} ${md.replace(/(\s)(#+)$/, '$1\\$2')}`.trimEnd();
	}
	if (t === 'hr' && bare) return '---';
	if (t === 'blockquote' && bare) {
		return blocks(Array.from(el.childNodes), w).split('\n').map((l) => (l ? '> ' + l : '>')).join('\n');
	}
	if (t === 'ul' || t === 'ol') return list(el, w, prev);
	if (t === 'table') return table(el, w);
	if (t === 'pre' && bare && el.childNodes.length === 1 && tag(el.firstChild!) === 'code') {
		const code = el.firstChild as Element;
		const lang = /^language-(\S+)$/.exec(code.getAttribute('class') ?? '')?.[1];
		if (code.children.length || extra(code, ...(lang ? ['class'] : []))) return null;
		const s = code.textContent ?? '';
		const fence = '`'.repeat(Math.max(2, ...(s.match(/`+/g) ?? []).map((r) => r.length)) + 1);
		return `${fence}${lang ?? ''}\n${s.replace(/\n$/, '')}\n${fence}`;
	}
	return null;
}

/** An element as an HTML block: no blank lines in it (they would end it), except in pre and code. */
function raw(el: Element): string {
	const html = el.outerHTML;
	return /^(pre|script|style|textarea)$/.test(el.localName) ? html : html.replace(/\n[ \t]*(?=\n)/g, '');
}

/** Block-level nodes as Markdown blocks a blank line apart; inline runs become paragraphs. */
function blocks(nodes: Node[], w: W, starts?: number[]): string {
	const out: string[] = [];
	let run: Node[] = [];
	let prev = '';
	let len = 0;
	const add = (md: string) => {
		if (!md) return;
		len += (out.length ? 2 : 0) + md.length;
		out.push(md);
	};
	const end = () => {
		if (run.some((n) => n.nodeType !== 3 || n.textContent!.trim())) add(para(run, w));
		run = [];
	};
	for (const n of nodes) {
		if (!isEl(n) || !BLOCK.test(n.localName)) {
			if (starts && isEl(n)) starts.push(len + (out.length ? 2 : 0));
			if (n.nodeType === 8) {
				end();
				add(`<!--${(n as Comment).data}-->`);
				prev = '';
			} else run.push(n);
			continue;
		}
		end();
		starts?.push(len + (out.length ? 2 : 0));
		let md = block(n, w, prev);
		// Empty paragraphs have no Markdown: they go
		if (md === '' && n.localName === 'p') continue;
		if (md === null || !same([n], md, w)) md = raw(n);
		const m = /^(?:[-*]|\d+([.)]))(?= |$)/.exec(md);
		prev = m && /^[uo]l$/.test(n.localName) ? (m[1] ?? m[0]) : '';
		add(md);
	}
	end();
	return out.join('\n\n');
}

/**
 * A column's HTML (in the framework's classes, as the page has it) as
 * Markdown. `starts` gets the offset in the Markdown of each top-level
 * element, in order (for placing the caret).
 */
export function htmlToMarkdown(html: string, opts: MdOptions = {}, starts?: number[]): string {
	return blocks(Array.from(fragment(html).childNodes), opts, starts);
}
