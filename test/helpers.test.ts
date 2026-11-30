import { describe, expect, it } from 'vitest';
import { normaliseContent } from '../src/commands/normalise-legacy';
import { parseAttrText } from '../src/ui/dialogs/settings';

describe('normaliseContent', () => {
	it('unwraps lists from paragraphs and drops empty paragraphs (strike and <b> wait for reading the column)', () => {
		const el = document.createElement('div');
		el.innerHTML = '<p></p><p><ul><li>a</li></ul></p><p>x <strike>y</strike></p><p style="">z</p>';
		normaliseContent(el);
		expect(el.innerHTML).toBe('<ul><li>a</li></ul><p>x <strike>y</strike></p><p>z</p>');
	});
});

describe('custom attribute parsing', () => {
	it('reads name="value" lines', () => {
		expect(parseAttrText('data-a="1"\naria-label=\'Intro\'\nhidden\ndata-b=two')).toEqual({
			extra: { 'data-a': '1', 'aria-label': 'Intro', hidden: '', 'data-b': 'two' },
		});
	});
	it('rejects event handlers and owned attributes', () => {
		expect(parseAttrText('onclick="x()"')).toHaveProperty('error');
		expect(parseAttrText('class="a"')).toHaveProperty('error');
		expect(parseAttrText('bad line here')).toHaveProperty('error');
	});
});

describe('looseBreaks', () => {
	it('drops a line break left straight in the column between blocks, not one that is all there is', async () => {
		const { looseBreaks, semanticInline } = await import('../src/commands/normalise-legacy');
		const el = document.createElement('div');
		el.innerHTML = '<table><tbody><tr><td>a</td></tr></tbody></table><br><p>b<br>c</p>';
		looseBreaks(el);
		expect(el.innerHTML).toBe('<table><tbody><tr><td>a</td></tr></tbody></table><p>b<br>c</p>');
		const only = document.createElement('div');
		only.innerHTML = '<br>';
		looseBreaks(only);
		expect(only.innerHTML).toBe('<br>');
		const s = document.createElement('div');
		s.innerHTML = '<p><strike>x</strike> <b>y</b></p>';
		semanticInline(s);
		expect(s.innerHTML).toBe('<p><s>x</s> <strong>y</strong></p>');
	});
});
