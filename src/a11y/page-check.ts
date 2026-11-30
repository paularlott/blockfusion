/**
 * Check page: rules over the content DOM for accessibility and quality
 * problems that can be found without a person (alt text, headings, links,
 * tables, embeds) and suggestions that help readers (long paragraphs, ALL
 * CAPS, typed bullets). The rules are pure: they read the elements and need
 * no layout, so they run in jsdom and on content that isn't on screen.
 * Contrast needs the rendered page and lives in plugins/checker.ts, which
 * feeds the editor's columns through here.
 *
 * Rule ids are stable: a CMS can count them or block publishing on them.
 */

/** A problem fails a check people rely on; a suggestion is advice. */
export type IssueLevel = 'problem' | 'suggestion';

export type RuleId =
	| 'contrast'
	| 'contrast-image'
	| 'img-alt-missing'
	| 'img-alt-unhelpful'
	| 'heading-empty'
	| 'heading-skipped'
	| 'heading-start'
	| 'link-empty'
	| 'link-vague'
	| 'link-same-text'
	| 'link-javascript'
	| 'table-no-header'
	| 'embed-no-title'
	| 'list-fake'
	| 'text-long'
	| 'text-caps';

export type IssueGroup = 'contrast' | 'images' | 'headings' | 'links' | 'tables' | 'embeds' | 'lists' | 'text';

export interface Issue {
	/** Which rule found it (stable). */
	rule: RuleId;
	level: IssueLevel;
	/** The kind of problem, for grouping. */
	group: IssueGroup;
	/** What is wrong with this element, in a few words. */
	message: string;
	/** Why it matters and what to do: the rule's explanation. */
	help: string;
	rowId: string;
	colId: string;
	/** "row 1, column 2" */
	where: string;
	/** The element in words, numbered through the page: "image 2", "heading 3". */
	target: string;
	/** The element, when it can be pinned down. */
	el?: Element;
	/** The site colour mode the problem shows in (contrast only). */
	mode?: 'light' | 'dark';
	/** heading-skipped and heading-start: the level the heading should probably be. */
	suggestedLevel?: number;
}

export const GROUPS: Record<IssueGroup, string> = {
	contrast: 'Text contrast',
	images: 'Images',
	headings: 'Headings',
	links: 'Links',
	tables: 'Tables',
	embeds: 'Embedded content',
	lists: 'Lists',
	text: 'Readability',
};

export const RULES: Record<RuleId, { group: IssueGroup; level: IssueLevel; help: string }> = {
	contrast: { group: 'contrast', level: 'problem', help: 'Text this faint is hard to read for many people. Use a darker or lighter colour, or change the background.' },
	'contrast-image': { group: 'contrast', level: 'suggestion', help: 'The contrast of text over a picture can’t be measured. Check it by eye, or add a solid background behind the text.' },
	'img-alt-missing': { group: 'images', level: 'problem', help: 'People who can’t see the image hear nothing about it, or its file name. Describe it, or mark it as decorative.' },
	'img-alt-unhelpful': { group: 'images', level: 'problem', help: 'A file name or the word “image” tells nobody what the picture shows. Describe what it shows.' },
	'heading-empty': { group: 'headings', level: 'problem', help: 'An empty heading is read out as a heading with nothing in it. Add its text or remove it.' },
	'heading-skipped': { group: 'headings', level: 'problem', help: 'Heading levels show how the page is organised. Go down one level at a time, so a heading 2 is followed by a heading 3.' },
	'heading-start': { group: 'headings', level: 'problem', help: 'The page’s own title is the top heading, so the content’s headings start one level below it.' },
	'link-empty': { group: 'links', level: 'problem', help: 'A link with no text is announced as just “link”. Give it text, or alt text for its image.' },
	'link-vague': { group: 'links', level: 'problem', help: 'People often hear links on their own, in a list. Say where the link goes, such as “Read the 2025 report”.' },
	'link-same-text': { group: 'links', level: 'problem', help: 'Links with the same words should go to the same place. Make the text say what is different.' },
	'link-javascript': { group: 'links', level: 'problem', help: 'A javascript: link doesn’t work without scripts and can’t be opened in a new tab. Link to a real address.' },
	'table-no-header': { group: 'tables', level: 'problem', help: 'Without header cells, people using a screen reader can’t tell what each cell means. Make the first row (or column) headers.' },
	'embed-no-title': { group: 'embeds', level: 'problem', help: 'An embedded frame needs a title saying what it is, such as “Map of our office”. Add a title attribute in its code.' },
	'list-fake': { group: 'lists', level: 'suggestion', help: 'Typed bullets or numbers look like a list but aren’t read as one. Use the bulleted or numbered list button.' },
	'text-long': { group: 'text', level: 'suggestion', help: 'Long paragraphs are hard to read, especially on a phone. Split it into shorter ones.' },
	'text-caps': { group: 'text', level: 'suggestion', help: 'Text in capitals is harder to read, and some screen readers spell it out letter by letter. Write it in normal case.' },
};

/** A paragraph with more words than this is a suggestion to split it. */
export const LONG_PARAGRAPH_WORDS = 150;
/** This many words in a row in capitals is a suggestion to write them normally. */
export const ALL_CAPS_WORDS = 5;

/** Link text that says nothing about where the link goes. */
export const VAGUE_LINK_TEXT = ['click here', 'here', 'click', 'read more', 'more', 'link', 'this link', 'learn more', 'more info', 'find out more', 'go'];

export interface CheckColumn {
	rowId: string;
	colId: string;
	/** The column content. */
	root: Element;
	/** Where it is, e.g. "row 1, column 2". */
	where: string;
}

export interface PageCheckOptions {
	/**
	 * The heading level the content starts at (default 2): the page's own
	 * title is usually an h1 outside the content. Content headings above it
	 * are flagged, and the first heading should be at this level or above.
	 */
	headingStart?: number;
}

const HEADINGS = 'h1,h2,h3,h4,h5,h6';
/** Elements counted through the page so an issue can say "image 2". */
const NOUNS: Array<[string, string]> = [
	['img', 'image'],
	[HEADINGS, 'heading'],
	['a[href]', 'link'],
	['table', 'table'],
	['iframe,embed', 'embedded frame'],
	['p', 'paragraph'],
	['li', 'list item'],
	['th,td', 'table cell'],
	['blockquote', 'quote'],
];
/** Blocks whose own text the text rules read (the innermost ones). */
const TEXT_BLOCKS = 'p,li,h1,h2,h3,h4,h5,h6,td,th,dt,dd,figcaption,blockquote,caption';

/**
 * Name elements in words, numbered through the page ("image 2", "heading
 * 3"), so a "Go to" button can say which one. Text in an element that isn't
 * counted is named by the nearest one around it.
 */
export function namer(cols: CheckColumn[]): (el: Element, col: CheckColumn) => string {
	const names = new Map<Element, string>();
	for (const [sel, noun] of NOUNS) {
		let n = 0;
		for (const c of cols) for (const el of Array.from(c.root.querySelectorAll(sel))) if (!names.has(el)) names.set(el, `${noun} ${++n}`);
	}
	return (el, c) => {
		for (let n: Element | null = el; n && n !== c.root; n = n.parentElement) {
			const name = names.get(n);
			if (name) return name;
		}
		return `text in ${c.where}`;
	};
}

const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
const squash = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** The name a screen reader gives a link: aria-label, else its text and image alt text, else its title. */
export function linkName(a: Element): string {
	const label = squash(a.getAttribute('aria-label'));
	if (label) return label;
	let name = '';
	const walk = (n: Node) => {
		if (n.nodeType === 3) name += n.textContent;
		else if (n.nodeType === 1) {
			const el = n as Element;
			if (el.getAttribute('aria-hidden') === 'true') return;
			if (el.tagName === 'IMG') name += ' ' + (el.getAttribute('alt') ?? '') + ' ';
			else el.childNodes.forEach(walk);
		}
	};
	a.childNodes.forEach(walk);
	return squash(name) || squash(a.getAttribute('title'));
}

/** Alt text that is a file name, or a placeholder word such as "image". */
export function unhelpfulAlt(alt: string, src = ''): boolean {
	const a = alt.trim();
	if (!a) return false;
	if (/^(an? )?(image|picture|photo|photograph|img|graphic|pic|placeholder|untitled|alt|alt text|thumbnail)( ?\d+)?\.?$/i.test(a)) return true;
	if (/\.(jpe?g|png|gif|webp|avif|svg|bmp|tiff?|heic)$/i.test(a)) return true;
	if (/^(img|dsc|dscn|dcim|pxl|screenshot|screen shot|photo|image)[-_ ]?\d[\w-]*$/i.test(a)) return true;
	const file = src.split(/[?#]/)[0].split('/').pop() ?? '';
	if (file && /[-_]/.test(a) && !/\s/.test(a) && (a === file || a === file.replace(/\.[a-z0-9]+$/i, ''))) return true;
	return false;
}

/** The lines of a paragraph, split at <br>. */
function lines(p: Element): string[] {
	const out = [''];
	const walk = (n: Node) => {
		if (n.nodeType === 3) out[out.length - 1] += n.textContent;
		else if ((n as Element).tagName === 'BR') out.push('');
		else n.childNodes.forEach(walk);
	};
	p.childNodes.forEach(walk);
	return out.map(squash).filter(Boolean);
}

/** A line that starts with a typed bullet ("•", "-", "*") or number ("1.", "2)", "a)"). */
const MARKER = /^(?:[•◦▪▫‣·●○■□–—*-]|\(?\d{1,3}[.)]|\(?[a-z][)])\s+\S/i;

/** The longest run of words in capitals in a piece of text. */
export function capsRun(text: string): number {
	let run = 0;
	let best = 0;
	for (const w of words(text)) {
		const letters = w.replace(/[^\p{L}]/gu, '');
		if (letters && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) best = Math.max(best, ++run);
		else if (letters) run = 0;
	}
	return best;
}

/**
 * Check columns of content (rich columns only: leave code out). Issues come
 * in page order within each rule pass; group them with `group`.
 */
export function checkColumns(cols: CheckColumn[], opts: PageCheckOptions = {}): Issue[] {
	const start = Math.min(6, Math.max(1, Math.round(opts.headingStart ?? 2)));
	const issues: Issue[] = [];

	const targetOf = namer(cols);
	const add = (c: CheckColumn, rule: RuleId, el: Element, message: string, extra: Partial<Issue> = {}) => {
		const r = RULES[rule];
		issues.push({ rule, level: r.level, group: r.group, message, help: r.help, rowId: c.rowId, colId: c.colId, where: c.where, target: targetOf(el, c), el, ...extra });
	};

	let last = start - 1;
	const linkTargets = new Map<string, string>();
	for (const c of cols) {
		const all = (sel: string) => Array.from(c.root.querySelectorAll(sel));

		for (const img of all('img') as HTMLImageElement[]) {
			if (img.getAttribute('aria-hidden') === 'true' || /^(presentation|none)$/.test(img.getAttribute('role') ?? '')) continue;
			const alt = img.getAttribute('alt');
			if (alt === null) add(c, 'img-alt-missing', img, 'Image has no alt text');
			else if (unhelpfulAlt(alt, img.getAttribute('src') ?? '')) add(c, 'img-alt-unhelpful', img, `Alt text “${squash(alt)}” doesn’t describe the image`);
		}

		for (const el of all(HEADINGS)) {
			const level = Number(el.tagName[1]);
			const text = squash(el.textContent) || Array.from(el.querySelectorAll('img[alt]')).some((i) => squash(i.getAttribute('alt')));
			if (!text) add(c, 'heading-empty', el, `Heading ${level} is empty`);
			if (level < start) add(c, 'heading-start', el, `Heading ${level} is above the page title’s level`, { suggestedLevel: start });
			else if (level > last + 1) {
				const from = last < start ? `the start (heading ${start})` : `heading ${last}`;
				add(c, 'heading-skipped', el, `Heading ${level} skips down from ${from}`, { suggestedLevel: Math.max(start, last + 1) });
			}
			last = level;
		}

		for (const a of all('a[href]')) {
			const href = (a.getAttribute('href') ?? '').trim();
			const name = linkName(a);
			if (/^javascript:/i.test(href)) add(c, 'link-javascript', a, name ? `Link “${name}” runs a script` : 'Link runs a script');
			if (!name) {
				add(c, 'link-empty', a, 'Link has no text');
				continue;
			}
			const key = name.toLowerCase().replace(/[\s.…:!»›>→-]+$/u, '').replace(/^[«‹<←-]+\s*/u, '').trim();
			if (VAGUE_LINK_TEXT.includes(key)) {
				add(c, 'link-vague', a, `Link text “${name}” doesn’t say where it goes`);
				continue;
			}
			if (/^javascript:/i.test(href) || href.startsWith('#') && href.length === 1) continue;
			const seen = linkTargets.get(key);
			if (seen === undefined) linkTargets.set(key, href);
			else if (seen !== href) add(c, 'link-same-text', a, `“${name}” also links somewhere else`);
		}

		for (const t of all('table')) {
			if (/^(presentation|none)$/.test(t.getAttribute('role') ?? '')) continue;
			if (!t.querySelector('th,[role=columnheader],[role=rowheader]')) add(c, 'table-no-header', t, 'Table has no header cells');
		}

		for (const f of all('iframe,embed')) {
			if (f.getAttribute('aria-hidden') === 'true') continue;
			if (!squash(f.getAttribute('title')) && !squash(f.getAttribute('aria-label')) && !f.getAttribute('aria-labelledby')) add(c, 'embed-no-title', f, 'Embedded frame has no title');
		}

		// Typed lists: several marked lines in one paragraph, or marked paragraphs in a row
		const done = new Set<Element>();
		for (const p of all('p')) {
			if (done.has(p)) continue;
			const own = lines(p);
			if (own.length > 1 && own.filter((l) => MARKER.test(l)).length > 1) {
				add(c, 'list-fake', p, 'Typed bullets or numbers instead of a list');
				continue;
			}
			if (own.length !== 1 || !MARKER.test(own[0])) continue;
			const run = [p];
			for (let n = p.nextElementSibling; n && n.tagName === 'P'; n = n.nextElementSibling) {
				const l = lines(n);
				if (l.length !== 1 || !MARKER.test(l[0])) break;
				run.push(n);
			}
			run.forEach((r) => done.add(r));
			if (run.length > 1) add(c, 'list-fake', p, `${run.length} paragraphs start with typed bullets or numbers`);
		}

		for (const p of all('p')) {
			const n = words(p.textContent ?? '').length;
			if (n > LONG_PARAGRAPH_WORDS) add(c, 'text-long', p, `Paragraph has ${n} words`);
		}

		for (const b of all(TEXT_BLOCKS)) {
			if (b.querySelector(TEXT_BLOCKS) || b.closest('pre,code')) continue;
			if (capsRun(b.textContent ?? '') >= ALL_CAPS_WORDS) {
				const sample = squash(b.textContent);
				add(c, 'text-caps', b, `Capitals: “${sample.length > 30 ? sample.slice(0, 30) + '…' : sample}”`);
			}
		}
	}
	return issues;
}

/** Check HTML (one column a string). For tests and for checking saved content without an editor. */
export function checkHtml(html: string | string[], opts: PageCheckOptions = {}): Issue[] {
	// An inert document: nothing loads or runs
	const doc = document.implementation.createHTMLDocument('');
	const list = Array.isArray(html) ? html : [html];
	return checkColumns(
		list.map((s, i) => {
			const root = doc.createElement('div');
			root.innerHTML = s;
			return { rowId: `r${i + 1}`, colId: `c${i + 1}`, root, where: `row ${i + 1}, column 1` };
		}),
		opts,
	);
}

/** "3 problems and 1 suggestion found" / "No problems found". */
export function summarise(issues: Issue[]): string {
	const p = issues.filter((i) => i.level === 'problem').length;
	const s = issues.length - p;
	const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
	if (!p && !s) return 'No problems found';
	if (!p) return `No problems found, ${n(s, 'suggestion')}`;
	return s ? `${n(p, 'problem')} and ${n(s, 'suggestion')} found` : `${n(p, 'problem')} found`;
}
