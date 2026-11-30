import { describe, expect, it } from 'vitest';
import { parseAttrText } from '../src/ui/dialogs/settings';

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
