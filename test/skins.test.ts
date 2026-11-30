/**
 * Skins (src/styles/skins.css): every colour pairing the chrome uses, in
 * every skin, in light and dark, checked numerically against WCAG 2.2 AA.
 * Translucent (glass) colours are checked against the colour blended over
 * pure white and over pure black, the worst any backdrop can make them.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { create } from '../src/index';
import { CANVAS_CSS } from '../src/ui/canvas-css';

const base = readFileSync(resolve(process.cwd(), 'src/styles/blockfusion.css'), 'utf8');
const skins = readFileSync(resolve(process.cwd(), 'src/styles/skins.css'), 'utf8');

type RGBA = [number, number, number, number];
type Tokens = Record<string, string>;
type Surfaces = Record<string, string | string[]>;

/** The --bf-* colours (hex or rgb()) declared in the first rule whose selector starts so. */
function block(css: string, selectorStart: string): Tokens {
	const i = css.indexOf(selectorStart);
	if (i < 0) throw new Error('missing ' + selectorStart);
	const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
	const out: Tokens = {};
	for (const m of body.matchAll(/--bf-([\w-]+):\s*([^;]+);/g)) {
		if (/^(#[0-9a-f]{6}|rgb\([^)]*\))$/i.test(m[2].trim())) out[m[1]] = m[2].trim();
	}
	return out;
}

function parse(c: string): RGBA {
	if (c.startsWith('#')) return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(1) as RGBA;
	const m = c.match(/rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+))?\s*\)/);
	if (!m) throw new Error('colour ' + c);
	return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
}

function luminance([r, g, b]: number[]): number {
	const f = (v: number) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

const ratioOf = (a: number[], b: number[]) => {
	const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
	return (x + 0.05) / (y + 0.05);
};

const over = (c: RGBA, bg: number[]) => c.slice(0, 3).map((v, i) => v * c[3] + bg[i] * (1 - c[3]));
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

/**
 * The colours a background can show as: itself, or (translucent) blended over
 * white and over black. A list is layers, bottom first (a chip on a surface).
 */
function shows(c: string | string[]): number[][] {
	const layers = (Array.isArray(c) ? c : [c]).map(parse);
	if (layers.every((l) => l[3] < 1)) {
		return [WHITE, BLACK].map((back) => layers.reduce((acc, l) => over(l, acc), back));
	}
	// From the top-most opaque layer up
	const from = layers.map((l) => l[3] >= 1).lastIndexOf(true);
	return [layers.slice(from + 1).reduce((acc, l) => over(l, acc), layers[from].slice(0, 3))];
}

/** The worst contrast of a foreground over a background, either possibly translucent. */
function worst(fg: string, bg: string | string[]): number {
	let min = Infinity;
	for (const b of shows(bg)) {
		const f = parse(fg);
		min = Math.min(min, ratioOf(f[3] >= 1 ? f.slice(0, 3) : over(f, b), b));
	}
	return min;
}

const themes = {
	light: block(base, '.bf-editor {\n\t--bf-bg'),
	dark: block(base, '.bf-editor[data-bf-theme="dark"]'),
};

const SKINS = ['glass', 'compact', 'contrast'] as const;

/** A skin's tokens over the theme's, in each of the four ways a theme is chosen. */
function skinBlocks(skin: string) {
	const s = `[data-bf-skin="${skin}"]`;
	const has = skins.includes(`.bf-editor${s},`);
	const get = (sel: string) => (has ? block(skins, sel) : {});
	return {
		light: get(`.bf-editor${s},`),
		'dark (system)': get(`\t.bf-editor[data-bf-theme="auto"]${s} {`),
		'dark (forced or host)': get(`[data-theme="dark"] .bf-editor[data-bf-theme="auto"]${s},`),
	};
}

/** Tokens are colours; the layered surfaces are lists of them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function tokensFor(skin: string, theme: 'light' | 'dark'): Record<string, any> {
	const b = skinBlocks(skin);
	const own = theme === 'light' ? b.light : b['dark (forced or host)'];
	const c: Tokens = { ...themes[theme], ...own };
	const t: Surfaces = { ...c };
	// Floating surfaces and docked chrome: glass has its own; otherwise they are the surface
	const float = c['glass-float'] ?? c.surface;
	const dock = c['glass-surface'] ?? c.surface;
	t['float-bg'] = float;
	t['dock-bg'] = dock;
	t['frame'] = c['glass-frame'] ?? c.bg;
	// Layered on those: the top of the sheen, and a frosted chip (a hovered button, a button, a card)
	const chip = c['glass-chip'] ?? c.surface;
	const sheen = c['glass-sheen'] ?? 'rgb(0 0 0 / 0)';
	t['sheen-on-float'] = [float, sheen];
	t['sheen-on-dock'] = [dock, sheen];
	t['chip-on-float'] = [float, sheen, chip];
	t['chip-on-dock'] = [dock, sheen, chip];
	return t;
}

// The pairings in test/contrast.test.ts, plus the floating surfaces, docked chrome and the frame
const layered = ['sheen-on-float', 'sheen-on-dock', 'chip-on-float', 'chip-on-dock'];
const surfaces = ['bg', 'surface', 'surface-2', 'surface-3', 'float-bg', 'dock-bg', 'frame', ...layered];
const pairs: Array<[string, string[], number]> = [
	['fg', surfaces, 4.5],
	['fg-muted', surfaces, 4.5],
	['fg-subtle', surfaces, 4.5],
	['primary', ['bg', 'surface', 'surface-2', 'primary-soft', 'float-bg', 'dock-bg', 'frame', ...layered], 4.5],
	['danger', ['bg', 'surface', 'surface-2', 'danger-soft', 'float-bg', 'dock-bg', 'frame', ...layered], 4.5],
	// The accent chip (a pressed toolbar button, a primary button) stands out from the surfaces it sits on
	['primary-solid', ['surface', 'float-bg', 'dock-bg', 'sheen-on-float', 'sheen-on-dock'], 3],
	['fg', ['primary-soft', 'danger-soft'], 4.5],
	['on-solid', ['primary-solid', 'primary-solid-hover', 'danger-solid'], 4.5],
	['surface', ['fg'], 4.5],
	['control', surfaces, 3],
	['focus', [...surfaces, 'primary-soft'], 3],
	['primary', ['primary-soft'], 3],
	['danger', ['primary-soft'], 4.5],
	['fg-muted', ['primary-soft'], 4.5],
	['control', ['primary-soft'], 3],
];

describe('skins: colour tokens meet WCAG AA', () => {
	for (const skin of ['default', ...SKINS]) {
		for (const theme of ['light', 'dark'] as const) {
			describe(`${skin}, ${theme}`, () => {
				const t = tokensFor(skin, theme);
				for (const [fg, bgs, min] of pairs) {
					for (const bg of bgs) {
						it(`${fg} on ${bg} >= ${min}:1`, () => {
							expect(t[fg], fg).toBeTruthy();
							expect(t[bg], bg).toBeTruthy();
							expect(worst(t[fg] as string, t[bg])).toBeGreaterThanOrEqual(min);
						});
					}
				}
			});
		}
	}

	for (const skin of SKINS) {
		it(`${skin}: the system dark, host and forced blocks agree, and light and dark set the same tokens`, () => {
			const b = skinBlocks(skin);
			expect(b['dark (system)']).toEqual(b['dark (forced or host)']);
			expect(Object.keys(b.light).sort()).toEqual(Object.keys(b['dark (system)']).sort());
		});
	}

	it('glass surfaces are translucent (floating ones at least 65% opaque, docked chrome and the frame 80%), and text never is', () => {
		for (const theme of ['light', 'dark'] as const) {
			const t = tokensFor('glass', theme);
			for (const [k, floor] of [['glass-float', 0.65], ['glass-surface', 0.8], ['glass-frame', 0.8]] as const) {
				const a = parse(t[k])[3];
				expect(a, k).toBeLessThan(1);
				expect(a, k).toBeGreaterThanOrEqual(floor);
			}
			// Floating surfaces are visibly more see-through than the docked chrome
			expect(parse(t['glass-float'])[3]).toBeLessThanOrEqual(0.7);
			for (const k of ['fg', 'fg-muted', 'fg-subtle', 'primary', 'danger', 'control', 'focus']) expect(parse(t[k])[3]).toBe(1);
		}
	});

	it('high contrast: text is at least 7:1 (AAA) and surfaces are pure black or white', () => {
		for (const theme of ['light', 'dark'] as const) {
			const t = tokensFor('contrast', theme);
			const plain = theme === 'light' ? '#ffffff' : '#000000';
			for (const s of ['bg', 'surface', 'surface-2', 'surface-3']) expect(t[s]).toBe(plain);
			for (const fg of ['fg', 'fg-muted', 'fg-subtle', 'primary', 'danger']) {
				for (const bg of ['bg', 'surface', 'primary-soft']) expect(worst(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(7);
			}
			for (const k of ['border', 'border-strong', 'control']) expect(worst(t[k], t.surface)).toBeGreaterThanOrEqual(7);
		}
	});

	it('glass falls back to solid surfaces for reduced transparency, without blur support and in forced colours', () => {
		for (const q of ['@media (prefers-reduced-transparency: reduce)', '@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))', '@media (forced-colors: active)']) {
			const i = skins.indexOf(q);
			expect(i, q).toBeGreaterThan(0);
			const rule = skins.slice(i, skins.indexOf('}', i));
			expect(rule).toContain('--bf-float-bg: var(--bf-surface)');
			expect(rule).toContain('--bf-dock-bg: var(--bf-surface)');
			expect(rule).toContain('--bf-glass-chip: var(--bf-surface-2)');
			expect(rule).toContain('--bf-glass-sheen: transparent');
			expect(rule).toContain('--bf-glass-frame: var(--bf-bg)');
			expect(rule).toContain('--bf-float-filter: none');
		}
	});
});

describe('skins: the default skin is unchanged', () => {
	/** Every selector of every rule in a stylesheet (inside @media and @supports too). */
	const selectors = (css: string) =>
		[...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{[^{}]*\}/g)]
			.map((m) => m[1].trim())
			.filter((s) => !s.startsWith('@') && !/^(from|to|\d+%)/.test(s))
			.flatMap((s) => s.split(/,(?![^(]*\))/).map((x) => x.trim()));

	it('every rule in skins.css needs a skin other than default', () => {
		const list = selectors(skins);
		expect(list.length).toBeGreaterThan(50);
		for (const s of list) expect(s).toMatch(/\[data-bf-skin="(glass|compact|contrast)"\]/);
	});

	it('every canvas rule for a skin needs the skin class', () => {
		const list: string[] = [];
		for (const q of ['@media (forced-colors: none) {', '@media (forced-colors: none) and', '@supports not']) {
			for (let i = CANVAS_CSS.indexOf(q); i >= 0; i = CANVAS_CSS.indexOf(q, i + 1)) {
				const end = CANVAS_CSS.indexOf('\n}\n', i);
				list.push(...selectors(CANVAS_CSS.slice(CANVAS_CSS.indexOf('{', i) + 1, end)));
			}
		}
		expect(list.length).toBeGreaterThan(30);
		for (const s of list) expect(s).toMatch(/\.bf-skin-(contrast|glass)\b/);
	});

	it('the theme stylesheet only imports the skins', () => {
		expect(base).toMatch(/@import "\.\/skins\.css";/);
		expect(base.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/data-bf-skin/);
	});
});

describe('skins: compact keeps targets and text big enough', () => {
	const compact = skins.slice(skins.indexOf('/* ============================================================= compact */'), skins.indexOf('/* ============================================================ contrast */'));
	it('no size under 24px on a control, no text under 12px', () => {
		for (const m of compact.matchAll(/(min-height|min-width|width|height):\s*(\d+)px/g)) {
			// Icons inside a control may be smaller than the control
			const rule = compact.slice(compact.lastIndexOf('}', m.index) + 1, m.index);
			if (/bf-icon|bf-chevron|bf-menu-icon/.test(rule)) continue;
			expect(+m[2], m[0]).toBeGreaterThanOrEqual(24);
		}
		for (const m of compact.matchAll(/font-size:\s*(\d+)px/g)) expect(+m[1]).toBeGreaterThanOrEqual(12);
	});
});

describe('skins: the option and setSkin', () => {
	it('sets data-bf-skin on the editor, defaults to default, and switches without recreating', async () => {
		const ta = document.createElement('textarea');
		document.body.append(ta);
		const ed = create(ta, { skin: 'glass' });
		expect(ed.root.getAttribute('data-bf-skin')).toBe('glass');
		const seen: string[] = [];
		ed.on('skinchange', (e) => seen.push((e as { skin: string }).skin));
		const root = ed.root;
		ed.setSkin('contrast');
		expect(ed.root).toBe(root);
		expect(ed.root.getAttribute('data-bf-skin')).toBe('contrast');
		ed.setSkin('contrast');
		ed.setSkin('Not a skin!');
		expect(ed.root.getAttribute('data-bf-skin')).toBe('default');
		expect(seen).toEqual(['contrast', 'default']);
		ed.destroy();

		const plain = create(document.body.appendChild(document.createElement('textarea')));
		expect(plain.root.getAttribute('data-bf-skin')).toBe('default');
		plain.destroy();
	});
});

describe('skins: canvas affordances in high contrast', () => {
	it('lines, handles and rings are black and white, two-tone', () => {
		expect(CANVAS_CSS).toMatch(/\.bf-skin-contrast \{[^}]*--bf-c-line: #000000;[^}]*--bf-c-halo: #ffffff;/);
		expect(CANVAS_CSS).toMatch(/\.bf-canvas-dark \.bf-skin-contrast \{[^}]*--bf-c-line: #ffffff;[^}]*--bf-c-halo: #000000;/);
		expect(ratioOf(BLACK, WHITE)).toBe(21);
		expect(CANVAS_CSS).toMatch(/\.bf-skin-contrast \.bf-handle:focus-visible[^{]*\{ outline: 3px solid var\(--bf-c-ring\) !important; outline-offset: 2px !important;/);
	});
});

describe('skins: canvas affordances in glass', () => {
	const light = block(CANVAS_CSS, '.bf-skin-glass {');
	const dark = { ...light, ...block(CANVAS_CSS, '.bf-canvas-dark .bf-skin-glass {') };
	const modes = { light, dark };

	for (const [name, c] of Object.entries(modes)) {
		describe(`${name} preview`, () => {
			it('the icon and text on a frosted chip are 4.5:1 whatever is behind it', () => {
				expect(worst(c['g-ink'], c['g-chip'])).toBeGreaterThanOrEqual(4.5);
			});
			it('a chip shows on a white page and on a black one: the chip on one, its outer ring on the other', () => {
				const chip = parse(c['g-chip']);
				const ring = parse(c['g-ring']);
				for (const page of [WHITE, BLACK]) {
					const edge = Math.max(ratioOf(over(chip, page), page), ratioOf(over(ring, page), page));
					expect(edge, `on ${page.join(',')}`).toBeGreaterThanOrEqual(3);
				}
			});
			it('the accent chip and rings are 3:1 on white and on black, the icon on the accent 4.5:1', () => {
				for (const k of ['c-accent', 'c-ring']) {
					expect(ratioOf(parse(c[k]), WHITE), k).toBeGreaterThanOrEqual(3);
					expect(ratioOf(parse(c[k]), BLACK), k).toBeGreaterThanOrEqual(3);
				}
				expect(worst(c['c-accent-ink'], c['c-accent'])).toBeGreaterThanOrEqual(4.5);
			});
			it('the raw code box and the empty page prompt keep their text at 4.5:1', () => {
				expect(worst(c['g-raw-ink'], c['g-raw'])).toBeGreaterThanOrEqual(4.5);
				expect(worst(c['g-raw-code'], c['g-raw'])).toBeGreaterThanOrEqual(4.5);
				expect(worst(c['c-muted'], c['g-pending'])).toBeGreaterThanOrEqual(4.5);
			});
		});
	}

	it('chips are translucent and blurred, solid with less transparency or without blur, and left to forced colours', () => {
		expect(parse(light['g-chip'])[3]).toBeLessThan(1);
		expect(CANVAS_CSS).toMatch(/@media \(forced-colors: none\) \{\n\.bf-skin-glass \{/);
		for (const q of ['@media (forced-colors: none) and (prefers-reduced-transparency: reduce)', '@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))']) {
			const i = CANVAS_CSS.indexOf(q);
			expect(i, q).toBeGreaterThan(0);
			const solid = block(CANVAS_CSS.slice(i), '.bf-skin-glass {');
			const solidDark = block(CANVAS_CSS.slice(i), '.bf-canvas-dark .bf-skin-glass {');
			for (const k of ['g-chip', 'g-raw', 'g-pending']) {
				expect(parse(solid[k])[3]).toBe(1);
				expect(parse(solidDark[k])[3]).toBe(1);
			}
			expect(CANVAS_CSS.slice(i, CANVAS_CSS.indexOf('}\n}', i))).toContain('--bf-g-filter: none');
			// The solid chips still pass
			expect(worst(light['g-ink'], solid['g-chip'])).toBeGreaterThanOrEqual(4.5);
			expect(worst(dark['g-ink'], solidDark['g-chip'])).toBeGreaterThanOrEqual(4.5);
			expect(worst(light['c-muted'], solid['g-pending'])).toBeGreaterThanOrEqual(4.5);
			expect(worst(dark['c-muted'], solidDark['g-pending'])).toBeGreaterThanOrEqual(4.5);
		}
	});
});
