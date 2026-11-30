/**
 * The characters the Special character… picker offers, in groups, and the
 * search and "recently used" rules (pure, so they are unit tested).
 */
import type { NamedValue } from '../types';

export interface CharGroup {
	id: string;
	name: string;
	chars: NamedValue[];
}

const NBSP = ' ';

/** Letters with an accent: [base letters, accent name, accent mark]. */
const ACCENTS: Array<[string, string, string]> = [
	['AEIOU', 'grave', '̀'],
	['AEIOUY', 'acute', '́'],
	['AEIOU', 'circumflex', '̂'],
	['ANO', 'tilde', '̃'],
	['AEIOU', 'diaeresis', '̈'],
	['A', 'ring', '̊'],
	['C', 'cedilla', '̧'],
	['CSZ', 'caron', '̌'],
];

function accented(): NamedValue[] {
	const out: NamedValue[] = [];
	for (const [letters, accent, mark] of ACCENTS) {
		for (const l of letters) {
			out.push({ name: `Capital ${l} ${accent}`, value: (l + mark).normalize('NFC') });
			out.push({ name: `Small ${l.toLowerCase()} ${accent}`, value: (l.toLowerCase() + mark).normalize('NFC') });
		}
	}
	out.push({ name: 'Small y diaeresis', value: 'ÿ' });
	out.push(
		{ name: 'Capital O stroke', value: 'Ø' },
		{ name: 'Small o stroke', value: 'ø' },
		{ name: 'Capital AE ligature', value: 'Æ' },
		{ name: 'Small ae ligature', value: 'æ' },
		{ name: 'Capital OE ligature', value: 'Œ' },
		{ name: 'Small oe ligature', value: 'œ' },
		{ name: 'Sharp s (eszett)', value: 'ß' },
		{ name: 'Capital eth', value: 'Ð' },
		{ name: 'Small eth', value: 'ð' },
		{ name: 'Capital thorn', value: 'Þ' },
		{ name: 'Small thorn', value: 'þ' },
		{ name: 'Small L stroke', value: 'ł' },
	);
	// Group by letter so a row reads A À Á Â ...
	return out.sort((a, b) => a.value.normalize('NFD')[0].toLowerCase().localeCompare(b.value.normalize('NFD')[0].toLowerCase()) || (a.value === a.value.toLowerCase() ? 1 : -1) - (b.value === b.value.toLowerCase() ? 1 : -1));
}

export const CHAR_GROUPS: CharGroup[] = [
	{
		id: 'punctuation',
		name: 'Punctuation and quotes',
		chars: [
			{ name: 'En dash', value: '–' },
			{ name: 'Em dash', value: '—' },
			{ name: 'Ellipsis', value: '…' },
			{ name: 'Left single quote', value: '‘' },
			{ name: 'Right single quote', value: '’' },
			{ name: 'Left double quote', value: '“' },
			{ name: 'Right double quote', value: '”' },
			{ name: 'Left angle quote', value: '«' },
			{ name: 'Right angle quote', value: '»' },
			{ name: 'Bullet', value: '•' },
			{ name: 'Middle dot', value: '·' },
			{ name: 'Non-breaking space', value: NBSP },
		],
	},
	{
		id: 'symbols',
		name: 'Symbols',
		chars: [
			{ name: 'Copyright', value: '©' },
			{ name: 'Registered trade mark', value: '®' },
			{ name: 'Trade mark', value: '™' },
			{ name: 'Section sign', value: '§' },
			{ name: 'Paragraph sign', value: '¶' },
			{ name: 'Degree', value: '°' },
			{ name: 'Plus or minus', value: '±' },
			{ name: 'Multiplication sign', value: '×' },
			{ name: 'Division sign', value: '÷' },
			{ name: 'One half', value: '½' },
			{ name: 'One quarter', value: '¼' },
			{ name: 'Three quarters', value: '¾' },
			{ name: 'Right arrow', value: '→' },
			{ name: 'Left arrow', value: '←' },
			{ name: 'Up arrow', value: '↑' },
			{ name: 'Down arrow', value: '↓' },
			{ name: 'Check mark', value: '✓' },
		],
	},
	{
		id: 'currency',
		name: 'Currency',
		chars: [
			{ name: 'Euro', value: '€' },
			{ name: 'Pound', value: '£' },
			{ name: 'Dollar', value: '$' },
			{ name: 'Yen', value: '¥' },
			{ name: 'Cent', value: '¢' },
		],
	},
	{ id: 'accented', name: 'Accented letters', chars: accented() },
];

/** The groups with the host's own characters added at the end. */
export function charGroups(extra: NamedValue[] = []): CharGroup[] {
	const own = extra.filter((c) => c && typeof c.value === 'string' && c.value && typeof c.name === 'string' && c.name.trim());
	return own.length ? [...CHAR_GROUPS, { id: 'more', name: 'More characters', chars: own }] : CHAR_GROUPS;
}

const tokens = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * The characters that match a search: every word typed starts a word of the
 * name ("acute e", "dash"), or the search is the character itself ("€").
 */
export function searchChars(chars: NamedValue[], query: string): NamedValue[] {
	const q = query.trim();
	if (!q) return chars;
	const words = tokens(q);
	return chars.filter((c) => {
		if (c.value === q) return true;
		const name = tokens(c.name);
		return words.length > 0 && words.every((w) => name.some((n) => n.startsWith(w)));
	});
}

/** The groups with only the matching characters, empty groups dropped. */
export function searchGroups(groups: CharGroup[], query: string): CharGroup[] {
	return groups.map((g) => ({ ...g, chars: searchChars(g.chars, query) })).filter((g) => g.chars.length);
}

/** `list` with `value` moved to the front, at most `max` long. */
export function addRecent(list: string[], value: string, max = 12): string[] {
	return [value, ...list.filter((v) => v !== value)].slice(0, max);
}

/** The recent characters that are still on offer, as named characters. */
export function recentChars(list: string[], groups: CharGroup[]): NamedValue[] {
	const all = groups.flatMap((g) => g.chars);
	return list.map((v) => all.find((c) => c.value === v)).filter((c): c is NamedValue => !!c);
}
