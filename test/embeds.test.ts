import { beforeAll, describe, expect, it } from 'vitest';
import { BUILTIN_PROVIDERS, addressIn, buildEmbed, resolveEmbed, seconds, setFrame } from '../src/commands/embed';
import { EMBED_RATIOS, type EmbedRatio } from '../src/converters/embed';
import { convertHTML, parseWith } from '../src/converters/convert';
import { builtinConverters, registerBuiltinConverters } from '../src/converters/index';
import { getConverter } from '../src/converters/registry';
import { create } from '../src/index';
import type { Editor } from '../src/editor';
import type { EmbedProvider } from '../src/types';

beforeAll(() => registerBuiltinConverters());

const src = (url: string, providers: EmbedProvider[] = BUILTIN_PROVIDERS) => resolveEmbed(url, providers)?.src ?? null;
const NC = 'https://www.youtube-nocookie.com/embed/';

describe('YouTube addresses', () => {
	it('watch, youtu.be, shorts, live, embed and mobile links', () => {
		expect(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(NC + 'dQw4w9WgXcQ');
		expect(src('https://youtu.be/dQw4w9WgXcQ')).toBe(NC + 'dQw4w9WgXcQ');
		expect(src('https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share')).toBe(NC + 'dQw4w9WgXcQ');
		expect(src('https://www.youtube.com/live/dQw4w9WgXcQ')).toBe(NC + 'dQw4w9WgXcQ');
		expect(src('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe(NC + 'dQw4w9WgXcQ');
		expect(src(NC + 'dQw4w9WgXcQ?start=5')).toBe(NC + 'dQw4w9WgXcQ?start=5');
		// No scheme: https is assumed
		expect(src('youtu.be/dQw4w9WgXcQ')).toBe(NC + 'dQw4w9WgXcQ');
	});

	it('Shorts are portrait', () => {
		const m = resolveEmbed('https://www.youtube.com/shorts/dQw4w9WgXcQ', BUILTIN_PROVIDERS)!;
		expect(m.src).toBe(NC + 'dQw4w9WgXcQ');
		expect(m.ratio).toBe('9x16');
		expect(resolveEmbed('https://youtu.be/dQw4w9WgXcQ', BUILTIN_PROVIDERS)!.ratio).toBe('16x9');
	});

	it('start times in every spelling', () => {
		expect(src('https://youtu.be/dQw4w9WgXcQ?t=90')).toBe(NC + 'dQw4w9WgXcQ?start=90');
		expect(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s')).toBe(NC + 'dQw4w9WgXcQ?start=90');
		expect(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ#t=1h2s')).toBe(NC + 'dQw4w9WgXcQ?start=3602');
		expect(seconds('45s')).toBe(45);
		expect(seconds('nonsense')).toBe(0);
	});

	it('playlists', () => {
		expect(src('https://www.youtube.com/playlist?list=PL1234_ab-C')).toBe(NC + 'videoseries?list=PL1234_ab-C');
		expect(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234')).toBe(NC + 'dQw4w9WgXcQ?list=PL1234');
	});

	it('refuses what is not a video', () => {
		expect(src('https://www.youtube.com/@channel')).toBeNull();
		expect(src('https://www.youtube.com/watch?v=short')).toBeNull();
		expect(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ"onload="x')).toBeNull();
		expect(src('https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
	});
});

describe('Vimeo addresses', () => {
	const P = 'https://player.vimeo.com/video/';
	it('pages, channels and showcases', () => {
		expect(src('https://vimeo.com/76979871')).toBe(P + '76979871?dnt=1');
		expect(src('https://vimeo.com/channels/staffpicks/76979871')).toBe(P + '76979871?dnt=1');
		expect(src('https://vimeo.com/showcase/123/video/76979871')).toBe(P + '76979871?dnt=1');
	});
	it('unlisted videos keep their hash', () => {
		expect(src('https://vimeo.com/76979871/8272103f6e')).toBe(P + '76979871?h=8272103f6e&dnt=1');
		expect(src('https://player.vimeo.com/video/76979871?h=8272103f6e')).toBe(P + '76979871?h=8272103f6e&dnt=1');
	});
	it('start times', () => {
		expect(src('https://vimeo.com/76979871#t=1m5s')).toBe(P + '76979871?dnt=1#t=65s');
	});
	it('refuses pages that are not videos', () => {
		expect(src('https://vimeo.com/user1234')).toBeNull();
		expect(src('https://player.vimeo.com/api/player.js')).toBeNull();
	});
});

describe('the allow-list', () => {
	it('refuses other sites, other schemes and credentials', () => {
		expect(src('https://example.com/video.mp4')).toBeNull();
		expect(src('javascript:alert(1)')).toBeNull();
		expect(src('data:text/html,<p>x')).toBeNull();
		expect(src('https://user:pw@www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
		expect(src('')).toBeNull();
	});

	it('a host adds providers: a template, or a function', () => {
		const maps: EmbedProvider = { name: 'Maps', kind: 'map', pattern: /^https:\/\/maps\.example\.com\/place\/(\w+)$/, embed: 'https://maps.example.com/embed/$1', ratio: '4x3' };
		const pods: EmbedProvider = { name: 'Pods', kind: 'podcast', pattern: /^https:\/\/pods\.example\.com\//, embed: (_m, u) => (u.searchParams.get('ep') ? { src: `https://pods.example.com/player?ep=${u.searchParams.get('ep')}`, title: 'Episode' } : null) };
		const list = [maps, pods, ...BUILTIN_PROVIDERS];
		expect(resolveEmbed('https://maps.example.com/place/harbour', list)).toMatchObject({ src: 'https://maps.example.com/embed/harbour', ratio: '4x3', provider: maps });
		expect(resolveEmbed('https://pods.example.com/show?ep=7', list)).toMatchObject({ src: 'https://pods.example.com/player?ep=7', title: 'Episode' });
		expect(resolveEmbed('https://pods.example.com/show', list)).toBeNull();
		// Only what the provider makes into an http(s) address
		const bad: EmbedProvider = { name: 'Bad', pattern: /^https:\/\/bad\.example\.com\//, embed: 'javascript:alert(1)' };
		expect(resolveEmbed('https://bad.example.com/x', [bad])).toBeNull();
	});

	it('takes the address out of pasted embed code', () => {
		expect(addressIn('<iframe width="560" src="https://www.youtube.com/embed/dQw4w9WgXcQ" title="YouTube video player"></iframe>')).toEqual({
			url: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
			title: 'YouTube video player',
		});
	});
});

describe('the iframe', () => {
	it('is lazy, titled, sandboxed and allowed what the provider needs', () => {
		const el = buildEmbed(document, { src: NC + 'dQw4w9WgXcQ', title: 'Tour', ratio: '4x3', provider: BUILTIN_PROVIDERS[0] });
		expect(el.className).toBe('bf-embed bf-embed-4x3');
		const f = el.querySelector('iframe')!;
		expect(f.getAttribute('title')).toBe('Tour');
		expect(f.getAttribute('loading')).toBe('lazy');
		expect(f.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
		expect(f.getAttribute('sandbox')).toContain('allow-scripts');
		expect(f.getAttribute('allow')).toContain('encrypted-media');
		expect(f.hasAttribute('allowfullscreen')).toBe(true);
	});

	it('a provider can turn the sandbox and full screen off', () => {
		const f = setFrame(document.createElement('iframe'), { src: 'https://x.example/', title: 'X', provider: { name: 'X', pattern: /x/, embed: '', sandbox: false, fullscreen: false } });
		expect(f.hasAttribute('sandbox')).toBe(false);
		expect(f.hasAttribute('allowfullscreen')).toBe(false);
	});
});

/** Each framework's wrapper for each shape, and its iframe's classes. */
const WRAP: Record<string, Record<EmbedRatio, string> & { item?: string }> = {
	fusioncss: {
		'16x9': 'class="embed-responsive responsive-16by9"',
		'4x3': 'class="embed-responsive responsive-4by3"',
		'1x1': 'class="embed-responsive" style="padding-bottom: 100%"',
		'9x16': 'class="embed-responsive" style="padding-bottom: 177.78%"',
	},
	bootstrap3: {
		'16x9': 'class="embed-responsive embed-responsive-16by9"',
		'4x3': 'class="embed-responsive embed-responsive-4by3"',
		'1x1': 'class="embed-responsive" style="padding-bottom: 100%"',
		'9x16': 'class="embed-responsive" style="padding-bottom: 177.78%"',
		item: 'embed-responsive-item',
	},
	bootstrap5: {
		'16x9': 'class="ratio ratio-16x9"',
		'4x3': 'class="ratio ratio-4x3"',
		'1x1': 'class="ratio ratio-1x1"',
		'9x16': 'class="ratio" style="--bs-aspect-ratio: 177.78%"',
	},
	bootstrap6: {
		'16x9': 'class="ratio ratio-16x9"',
		'4x3': 'class="ratio ratio-4x3"',
		'1x1': 'class="ratio ratio-1x1"',
		'9x16': 'class="ratio" style="aspect-ratio: 9 / 16"',
		item: 'w-100 h-100',
	},
	foundation5: {
		'16x9': 'class="flex-video widescreen"',
		'4x3': 'class="flex-video"',
		'1x1': 'class="flex-video" style="padding-bottom: 100%"',
		'9x16': 'class="flex-video" style="padding-bottom: 177.78%"',
	},
	foundation6: {
		'16x9': 'class="responsive-embed widescreen"',
		'4x3': 'class="responsive-embed"',
		'1x1': 'class="responsive-embed" style="padding-bottom: 100%"',
		'9x16': 'class="responsive-embed" style="padding-bottom: 177.78%"',
	},
	tailwind: {
		'16x9': 'class="aspect-video"',
		'4x3': 'class="aspect-[4/3]"',
		'1x1': 'class="aspect-square"',
		'9x16': 'class="aspect-[9/16]"',
		item: 'w-full h-full',
	},
	cssgrid: {
		'16x9': 'class="bf-embed bf-embed-16x9"',
		'4x3': 'class="bf-embed bf-embed-4x3"',
		'1x1': 'class="bf-embed bf-embed-1x1"',
		'9x16': 'class="bf-embed bf-embed-9x16"',
	},
};

const FRAME = 'src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Tour"';
const neutral = (r: EmbedRatio) => `<div class="bf-embed bf-embed-${r}"><iframe ${FRAME}></iframe></div>`;
const framed = (id: string, r: EmbedRatio) => `<div ${WRAP[id][r]}><iframe ${FRAME}${WRAP[id].item ? ` class="${WRAP[id].item}"` : ''}></iframe></div>`;

describe('embed wrappers in each framework', () => {
	it('covers every built-in framework', () => {
		expect(Object.keys(WRAP).sort()).toEqual(builtinConverters.map((c) => c.id).sort());
	});

	for (const id of Object.keys(WRAP)) {
		for (const r of EMBED_RATIOS) {
			it(`${id} ${r}: written in the framework's markup and read back`, () => {
				const c = getConverter(id)!;
				expect(c.mapHtml(neutral(r), 'out')).toBe(framed(id, r));
				expect(c.mapHtml(framed(id, r), 'in')).toBe(neutral(r));
			});
		}

		it(`${id}: a page with an embed round-trips through the model`, () => {
			const c = getConverter(id)!;
			const doc = { rows: [{ id: 'r', kind: 'grid' as const, cols: [{ id: 'c', kind: 'rich' as const, span: { base: 12 }, html: `<p>Intro</p>${neutral('16x9')}` }] }] };
			const html = c.render(doc);
			expect(html).toContain(framed(id, '16x9'));
			const back = parseWith(c, html);
			expect(back.rows[0].cols[0].html).toBe(`<p>Intro</p>${neutral('16x9')}`);
			expect(c.render(back)).toBe(html);
		});
	}

	it('keeps other classes and styles on the wrapper', () => {
		const bs5 = getConverter('bootstrap5')!;
		const html = '<div class="ratio ratio-4x3 shadow" style="max-width: 40rem"><iframe src="x" title="t"></iframe></div>';
		const n = bs5.mapHtml(html, 'in');
		expect(n).toBe('<div class="bf-embed bf-embed-4x3 shadow" style="max-width: 40rem"><iframe src="x" title="t"></iframe></div>');
		expect(bs5.mapHtml(n, 'out')).toBe(html);
	});

	it('a wrapper with the framework default shape', () => {
		expect(getConverter('foundation6')!.mapHtml('<div class="responsive-embed"><iframe src="x" title="t"></iframe></div>', 'in')).toContain('bf-embed-4x3');
		expect(getConverter('fusioncss')!.mapHtml('<div class="embed-responsive"><iframe src="x" title="t"></iframe></div>', 'in')).toContain('bf-embed-16x9');
	});

	it('leaves other divs and iframes alone', () => {
		const bs5 = getConverter('bootstrap5')!;
		const html = '<div class="ratio ratio-16x9"><p>Not a frame</p></div><iframe src="x" title="t"></iframe>';
		expect(bs5.mapHtml(html, 'in')).toBe(html);
	});

	it('converts between frameworks', () => {
		const bs3 = `<div class="row"><div class="col-md-12">${framed('bootstrap3', '4x3')}</div></div>`;
		const tw = convertHTML(bs3, 'tailwind');
		expect(tw).toContain(framed('tailwind', '4x3'));
		expect(convertHTML(tw, 'foundation6')).toContain(framed('foundation6', '4x3'));
	});

	it('the CSS grid stylesheet shapes bf-embed', () => {
		const css = getConverter('cssgrid')!.stylesheet!;
		expect(css).toContain('.bf-embed{position:relative;aspect-ratio:16/9}');
		expect(css).toContain('.bf-embed-9x16{aspect-ratio:9/16}');
		expect(css).toContain('.bf-embed>iframe{position:absolute;inset:0;width:100%;height:100%;border:0}');
	});
});

const tick = () => new Promise((r) => setTimeout(r, 0));

async function make(opts = {}, value = ''): Promise<Editor> {
	document.body.replaceChildren();
	const ta = document.createElement('textarea');
	ta.value = value;
	document.body.append(ta);
	const ed = create(ta, { converter: 'bootstrap5', ...opts });
	const f = ed.canvas.iframe;
	const d = f.contentDocument!;
	d.open();
	d.write(f.srcdoc);
	d.close();
	f.dispatchEvent(new Event('load'));
	await ed.ready;
	await tick();
	return ed;
}

const PAGE = `<div class="row"><div class="col-md-12"><p>Intro</p>${framed('bootstrap5', '16x9')}</div></div>`;

describe('embeds in the editor', () => {
	it('an embed in the canvas is one unit, its player inert, and none of that is saved', async () => {
		const ed = await make({}, PAGE);
		const unit = ed.canvas.doc.querySelector('[data-bf-content] .ratio')!;
		expect(unit.getAttribute('contenteditable')).toBe('false');
		expect(unit.getAttribute('aria-label')).toBe('YouTube video: Tour');
		expect(unit.querySelector('iframe')!.hasAttribute('inert')).toBe(true);
		const col = ed.doc.rows[0].cols[0];
		expect(ed.readCol(col.id)).toBe(`<p>Intro</p>${neutral('16x9')}`);
		expect(ed.getHTML()).not.toMatch(/data-bf|inert|contenteditable|aria-label/);
		ed.destroy();
	});

	it('Insert offers Video or embed…, whatever codeBlocks says', async () => {
		for (const codeBlocks of [true, false]) {
			const ed = await make({ codeBlocks }, PAGE);
			expect(ed.commands.has('embed')).toBe(true);
			expect(ed.insertItems.map((i) => i.label)).toContain('Video or embed…');
			ed.destroy();
		}
	});

	it('embeds: false turns them off', async () => {
		const ed = await make({ embeds: false }, PAGE);
		expect(ed.commands.has('embed')).toBe(false);
		expect(ed.insertItems.some((i) => i.id === 'embed')).toBe(false);
		// Embeds already there are still units whose player takes no clicks while editing
		expect(ed.canvas.doc.querySelector('[data-bf-content] iframe')!.hasAttribute('inert')).toBe(true);
		expect(ed.getHTML()).toContain(framed('bootstrap5', '16x9'));
		ed.destroy();
	});
});
