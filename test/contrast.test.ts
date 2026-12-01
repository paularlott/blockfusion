/**
 * Checks the chrome colour tokens numerically against WCAG 2.2 AA for every
 * pairing the stylesheet uses, in both themes.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(process.cwd(), 'src/styles/blockfusion.css'), 'utf8');

function block(selectorStart: string): Record<string, string> {
	const i = css.indexOf(selectorStart);
	if (i < 0) throw new Error('missing ' + selectorStart);
	const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
	const out: Record<string, string> = {};
	for (const m of body.matchAll(/--bf-([\w-]+):\s*(#[0-9a-f]{6})/gi)) out[m[1]] = m[2];
	return out;
}

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ratio(a: string, b: string): number {
	const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
	return (x + 0.05) / (y + 0.05);
}

const themes = {
	light: block('.bf-editor {\n\t--bf-bg'),
	dark: block('.bf-editor[data-bf-theme="dark"]'),
	'dark (system)': block('.bf-editor[data-bf-theme="auto"] {'),
	'light (host data-theme)': block('[data-theme="light"] .bf-editor'),
};

const surfaces = ['bg', 'surface', 'surface-2', 'surface-3'];
const pairs: Array<[string, string[], number]> = [
	['fg', surfaces, 4.5],
	['fg-muted', surfaces, 4.5],
	['fg-subtle', surfaces, 4.5],
	['primary', ['bg', 'surface', 'surface-2', 'primary-soft'], 4.5],
	['danger', ['bg', 'surface', 'surface-2', 'danger-soft'], 4.5],
	['fg', ['primary-soft', 'danger-soft'], 4.5],
	['on-solid', ['primary-solid', 'primary-solid-hover', 'danger-solid'], 4.5],
	// Tooltips invert fg and surface.
	['surface', ['fg'], 4.5],
	['control', surfaces, 3],
	['focus', [...surfaces, 'primary-soft'], 3],
	['primary', ['primary-soft'], 3],
	// A focused or pressed item: danger items, shortcut text and swatch borders on the pale accent
	['danger', ['primary-soft'], 4.5],
	['fg-muted', ['primary-soft'], 4.5],
	['control', ['primary-soft'], 3],
];

describe('colour tokens meet WCAG AA', () => {
	for (const [name, tokens] of Object.entries(themes)) {
		describe(name, () => {
			for (const [fg, bgs, min] of pairs) {
				for (const bg of bgs) {
					it(`${fg} on ${bg} >= ${min}:1`, () => {
						expect(tokens[fg], fg).toBeTruthy();
						expect(tokens[bg], bg).toBeTruthy();
						expect(ratio(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(min);
					});
				}
			}
		});
	}

	it('primary text is never on surface-3 (4.47:1 in light): a pressed button keeps its own background', () => {
		expect(ratio(themes.light.primary, themes.light['surface-3'])).toBeLessThan(4.5);
		expect(css).toMatch(/\.bf-tbtn\[aria-pressed="true"\]:hover,\s*\.bf-tbtn\[aria-pressed="true"\]\[aria-expanded="true"\]\s*\{\s*background: var\(--bf-primary-soft\)/);
	});

	it('the draft notice uses only tested pairings: fg on primary-soft, a primary edge (3:1), buttons on their own surface', () => {
		const rule = css.slice(css.indexOf('.bf-draft-notice {'), css.indexOf('}', css.indexOf('.bf-draft-notice {')));
		expect(rule).toMatch(/background: var\(--bf-primary-soft\)/);
		expect(rule).toMatch(/color: var\(--bf-fg\)/);
		expect(rule).toMatch(/border-inline-start: 4px solid var\(--bf-primary\)/);
		for (const t of Object.values(themes)) {
			expect(ratio(t.fg, t['primary-soft'])).toBeGreaterThanOrEqual(4.5);
			expect(ratio(t.primary, t['primary-soft'])).toBeGreaterThanOrEqual(3);
			expect(ratio(t.control, t['primary-soft'])).toBeGreaterThanOrEqual(3);
			expect(ratio(t.danger, t.surface)).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('the system dark theme matches the forced dark theme', () => {
		expect(themes['dark (system)']).toEqual(themes.dark);
		expect(themes['light (host data-theme)']).toEqual(themes.light);
	});

	it('canvas handle colours meet AA', () => {
		expect(ratio('#ffffff', '#0e7490')).toBeGreaterThanOrEqual(4.5);
		expect(ratio('#0c4a5c', '#ffffff')).toBeGreaterThanOrEqual(4.5);
		expect(ratio('#0c4a5c', '#e3f3f7')).toBeGreaterThanOrEqual(4.5);
		expect(ratio('#475569', '#f8fafc')).toBeGreaterThanOrEqual(4.5);
		expect(ratio('#0e7490', '#ffffff')).toBeGreaterThanOrEqual(3);
	});

	it('a Markdown column\'s text area: text, border and focus ring, light and dark previews', () => {
		// Light: text on white, the line and ring against white
		expect(ratio('#1e293b', '#ffffff')).toBeGreaterThanOrEqual(4.5);
		expect(ratio('#7c8797', '#ffffff')).toBeGreaterThanOrEqual(3);
		expect(ratio('#0e7490', '#ffffff')).toBeGreaterThanOrEqual(3);
		// Dark: text on #1e293b, the dark line and ring against it
		expect(ratio('#f1f5f9', '#1e293b')).toBeGreaterThanOrEqual(4.5);
		expect(ratio('#8a96a8', '#1e293b')).toBeGreaterThanOrEqual(3);
		expect(ratio('#22d3ee', '#1e293b')).toBeGreaterThanOrEqual(3);
	});

	it('find highlights: black text on them, and the marks against white and black pages', () => {
		const canvasCss = readFileSync(resolve(process.cwd(), 'src/ui/canvas-css.ts'), 'utf8');
		for (const name of ['bf-find', 'bf-find-current']) {
			const m = canvasCss.match(new RegExp(`::highlight\\(${name}\\) \\{ background-color: (#[0-9a-f]{6}); color: (#[0-9a-f]{6})`));
			expect(m, name).toBeTruthy();
			const [, bg, fg] = m!;
			expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
			expect(ratio(bg, '#ffffff')).toBeGreaterThanOrEqual(3);
			expect(ratio(bg, '#000000')).toBeGreaterThanOrEqual(3);
		}
		// The current match's ring: black edge for light pages, white halo for dark ones
		expect(ratio('#000000', '#ffffff')).toBeGreaterThanOrEqual(3);
	});
});
