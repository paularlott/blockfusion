import { describe, expect, it } from 'vitest';
import { joinStyle, splitStyle } from '../src/ui/dialogs/settings';

describe('row and column background styles', () => {
	it('an image defaults to cover, centred, without repeating', () => {
		const s = joinStyle({ color: '', image: '/a.jpg', fit: 'cover', position: 'center', rest: '' });
		expect(s).toContain('background-image: url("/a.jpg")');
		expect(s).toContain('background-size: cover');
		expect(s).toContain('background-repeat: no-repeat');
		expect(s).toContain('background-position: center');
	});

	it('reads back the fit and position it wrote, for every choice', () => {
		for (const fit of ['cover', 'contain', 'tile', 'natural'] as const) {
			for (const position of ['center', 'top', 'right bottom', 'left top']) {
				const back = splitStyle(joinStyle({ color: '#fff', image: '/a.jpg', fit, position, rest: 'padding: 1rem' }));
				expect([back.fit, back.position, back.image, back.rest]).toEqual([fit, position, '/a.jpg', 'padding: 1rem;']);
			}
		}
	});

	it('older content with only background-size: cover reads as cover', () => {
		expect(splitStyle('background-image: url("/a.jpg"); background-size: cover').fit).toBe('cover');
	});

	it('leaves a size or position the form doesn\'t offer in the other style, untouched', () => {
		const s = splitStyle('background-image: url("/a.jpg"); background-size: 40%; background-position: 10% 20%');
		expect(s.rest).toContain('background-size: 40%');
		expect(s.rest).toContain('background-position: 10% 20%');
		// and writing it back keeps them rather than the form's choices
		const out = joinStyle(s);
		expect(out).toContain('background-size: 40%');
		expect(out).toContain('background-position: 10% 20%');
	});

	it('no image: no fit or position is written', () => {
		expect(joinStyle({ color: '#eee', image: '', fit: 'cover', position: 'top', rest: '' })).toBe('background-color: rgb(238, 238, 238);');
	});
});

describe('background defaults', () => {
	it('no background yet: cover, centred', () => {
		expect([splitStyle('').fit, splitStyle('').position]).toEqual(['cover', 'center']);
		expect(splitStyle('padding: 1rem').fit).toBe('cover');
	});
});
