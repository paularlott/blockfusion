import { describe, expect, it } from 'vitest';
import { bootstrap3 } from '../src/converters/bootstrap3';
import { bootstrap5 } from '../src/converters/bootstrap5';
import { bootstrap6 } from '../src/converters/bootstrap6';
import { cssgrid } from '../src/converters/cssgrid';
import { foundation5 } from '../src/converters/foundation5';
import { foundation6 } from '../src/converters/foundation6';
import { fusioncss } from '../src/converters/fusioncss';
import { tailwind } from '../src/converters/tailwind';
import { matchLinkStyle, setLinkStyle, swapLinkStyle } from '../src/commands/linkstyle';
import { CHAR_GROUPS, addRecent, charGroups, recentChars, searchChars, searchGroups } from '../src/commands/specialchars';

const all = CHAR_GROUPS.flatMap((g) => g.chars);
const named = (n: string) => all.find((c) => c.name === n)?.value;

describe('special characters', () => {
	it('has the common characters, each with a name', () => {
		for (const [n, v] of [['En dash', '–'], ['Em dash', '—'], ['Ellipsis', '…'], ['Non-breaking space', ' '], ['Copyright', '©'], ['Euro', '€'], ['Capital E acute', 'É'], ['Small u diaeresis', 'ü'], ['Sharp s (eszett)', 'ß']]) expect(named(n)).toBe(v);
		expect(all.every((c) => c.name && c.value)).toBe(true);
		expect(new Set(all.map((c) => c.name)).size).toBe(all.length);
		expect(new Set(all.map((c) => c.value)).size).toBe(all.length);
	});

	it('searches by the start of any word of the name, or the character itself', () => {
		expect(searchChars(all, 'em dash').map((c) => c.value)).toEqual(['—']);
		expect(searchChars(all, 'DASH').map((c) => c.value)).toEqual(['–', '—']);
		expect(searchChars(all, 'acute e').map((c) => c.value)).toContain('é');
		expect(searchChars(all, 'non-breaking').map((c) => c.value)).toEqual([' ']);
		expect(searchChars(all, '€').map((c) => c.name)).toEqual(['Euro']);
		expect(searchChars(all, 'zzz')).toEqual([]);
		expect(searchChars(all, '  ')).toBe(all);
		expect(searchGroups(CHAR_GROUPS, 'euro').map((g) => g.id)).toEqual(['currency']);
	});

	it('adds the host characters under their own heading, ignoring bad entries', () => {
		const g = charGroups([{ name: 'Snowman', value: '☃' }, { name: '', value: 'x' }, { name: 'No value', value: '' }]);
		expect(g[g.length - 1].chars).toEqual([{ name: 'Snowman', value: '☃' }]);
		expect(charGroups()).toBe(CHAR_GROUPS);
	});

	it('keeps recent characters newest first, without repeats, and drops those no longer offered', () => {
		let r = addRecent([], '€');
		r = addRecent(r, '—');
		r = addRecent(r, '€');
		expect(r).toEqual(['€', '—']);
		expect(addRecent(Array.from({ length: 12 }, (_, i) => String(i)), 'x')).toHaveLength(12);
		expect(recentChars(['—', '☃'], CHAR_GROUPS).map((c) => c.name)).toEqual(['Em dash']);
	});
});

describe('link styles', () => {
	const styles = [
		{ name: 'Button', value: 'button' },
		{ name: 'Primary', value: 'button primary' },
		{ name: 'Accent', value: 'button accent' },
	];

	it('matches the most specific style the classes carry', () => {
		expect(matchLinkStyle(['button'], styles)?.name).toBe('Button');
		expect(matchLinkStyle(['button', 'primary'], styles)?.name).toBe('Primary');
		expect(matchLinkStyle(['mine', 'accent', 'button'], styles)?.name).toBe('Accent');
		expect(matchLinkStyle(['primary'], styles)).toBeNull();
		expect(matchLinkStyle([], styles)).toBeNull();
	});

	it('swaps only the style classes and keeps the rest', () => {
		expect(swapLinkStyle(['mine', 'button', 'primary', 'big'], styles, styles[2])).toEqual(['mine', 'big', 'button', 'accent']);
		expect(swapLinkStyle(['mine', 'button', 'primary'], styles, null)).toEqual(['mine']);
		expect(swapLinkStyle(['mine'], styles, styles[0])).toEqual(['mine', 'button']);
		expect(swapLinkStyle(['button', 'primary'], styles, styles[0])).toEqual(['button']);
	});

	it('sets and clears the class attribute', () => {
		const a = document.createElement('a');
		setLinkStyle(a, styles, styles[1]);
		expect(a.outerHTML).toBe('<a class="button primary"></a>');
		setLinkStyle(a, styles, null);
		expect(a.outerHTML).toBe('<a></a>');
	});
});

describe('converters supply the link styles', () => {
	const expected: Array<[string, typeof bootstrap5, string[]]> = [
		['bootstrap3', bootstrap3, ['btn btn-primary', 'btn btn-default']],
		['bootstrap5', bootstrap5, ['btn btn-primary', 'btn btn-secondary', 'btn btn-outline-primary']],
		['foundation6', foundation6, ['button', 'button secondary', 'button hollow']],
		['fusioncss', fusioncss, ['button', 'button primary', 'button accent']],
	];
	it.each(expected)('%s', (_id, c, values) => {
		expect(c.linkStyles!.map((s) => s.value)).toEqual(values);
	});
	it('has some for Bootstrap 6 and Foundation 5, none for Tailwind and CSS grid', () => {
		expect(bootstrap6.linkStyles!.length).toBeGreaterThan(1);
		expect(foundation5.linkStyles!.length).toBeGreaterThan(1);
		expect(tailwind.linkStyles).toBeUndefined();
		expect(cssgrid.linkStyles).toBeUndefined();
	});
	it('survive a round trip through the neutral classes, so a saved style loads as the same style', () => {
		for (const c of [bootstrap3, bootstrap5, bootstrap6, foundation5, foundation6, fusioncss]) {
			for (const s of c.linkStyles!) {
				const html = `<p><a class="${s.value}" href="#">x</a></p>`;
				const back = c.mapHtml(c.mapHtml(html, 'in'), 'out');
				const cls = /class="([^"]*)"/.exec(back)![1].split(' ');
				expect(matchLinkStyle(cls, c.linkStyles!)?.value, `${c.id}: ${s.value}`).toBe(s.value);
			}
		}
	});
});
