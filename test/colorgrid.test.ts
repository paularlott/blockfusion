import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_COLORS } from '../src/editor';
import { openColorGrid } from '../src/ui/colorgrid';

const key = (k: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const name = () => document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.textContent;

describe('colour palette', () => {
	it('starts on the current colour, moves in two dimensions and picks', () => {
		const onPick = vi.fn();
		const opener = document.createElement('button');
		document.body.append(opener);
		openColorGrid(document.body, {
			label: 'Text colour',
			colors: DEFAULT_COLORS,
			current: '#2f9e57',
			removeLabel: 'Default colour',
			anchor: new DOMRect(0, 0, 10, 10),
			returnFocus: opener,
			onPick,
			onCustom: () => {},
		});
		const grid = document.querySelector('.bf-colorgrid')!;
		expect(grid.getAttribute('role')).toBe('menu');
		expect(name()).toBe('Green');
		expect(document.activeElement!.getAttribute('aria-checked')).toBe('true');
		key('ArrowDown');
		expect(name()).toBe('Dark green');
		key('ArrowRight');
		expect(name()).toBe('Dark yellow');
		key('ArrowUp');
		key('ArrowUp');
		expect(name()).toBe('Light yellow');
		(document.activeElement as HTMLElement).click();
		expect(onPick).toHaveBeenCalledWith('#fbefb7');
		expect(document.querySelector('.bf-colorgrid')).toBeNull();
		expect(document.activeElement).toBe(opener);
	});

	it('has white, names every swatch, and offers Remove and Custom', () => {
		const onPick = vi.fn();
		const onCustom = vi.fn();
		const close = openColorGrid(document.body, { label: 'Highlight', colors: DEFAULT_COLORS, current: null, recent: ['#123456'], removeLabel: 'No highlight', anchor: new DOMRect(), onPick, onCustom });
		const swatches = Array.from(document.querySelectorAll('.bf-colorgrid-swatch'));
		expect(swatches.map((s) => s.getAttribute('aria-label'))).toContain('White');
		expect(swatches.every((s) => s.getAttribute('aria-label'))).toBe(true);
		expect(swatches).toHaveLength(21); // 20 and one recent
		// Nothing set: No highlight is the checked one, and has focus
		expect(name()).toContain('No highlight');
		key('Escape');
		expect(document.querySelector('.bf-colorgrid')).toBeNull();
		close();
	});
});
