import { describe, expect, it } from 'vitest';
import type { Editor } from '../src/editor';
import { isSpacerRow, nextHeight, resizeSpacer, spacerHtml, spacerOf, SPACER_DEFAULT } from '../src/commands/spacer';
import { createRow } from '../src/model/doc';
import { layoutDialog } from '../src/ui/dialogs/layout';

describe('spacers', () => {
	it('recognises a new spacer and an old content builder one', () => {
		expect(spacerOf(spacerHtml())).toEqual({ kind: 'style', height: SPACER_DEFAULT });
		expect(spacerOf('<div class="spacer height-80"></div>')).toEqual({ kind: 'class', height: 80 });
		expect(spacerOf(' <div class="height-120 spacer">&nbsp;</div> ')).toEqual({ kind: 'class', height: 120 });
		expect(spacerOf('<div style="height: 60px;" class="spacer"></div>')).toEqual({ kind: 'style', height: 60 });
	});

	it('leaves anything else alone', () => {
		for (const html of [
			'<div class="spacer"></div>', // no height
			'<div style="height:40px"></div>', // not a spacer
			'<div class="spacer height-40">Text</div>',
			'<div class="spacer" style="height:2rem"></div>',
			'<div class="spacer height-40" style="color:red"></div>',
			'<p class="spacer height-40"></p>',
			'<div class="spacer" style="height:40px"></div><p>More</p>',
			'<div class="myspacer height-40"></div>',
		])
			expect(spacerOf(html), html).toBeNull();
	});

	it('steps through 20px heights, to the nearest step from between them, and stops at the ends', () => {
		expect(nextHeight(40, 1)).toBe(60);
		expect(nextHeight(40, -1)).toBe(20);
		expect(nextHeight(50, 1)).toBe(60);
		expect(nextHeight(50, -1)).toBe(40);
		expect(nextHeight(20, -1)).toBeNull();
		expect(nextHeight(300, 1)).toBeNull();
		expect(nextHeight(5, 1)).toBe(20);
		expect(nextHeight(400, -1)).toBe(300);
	});

	it('changes the inline height, or the old class, and nothing else', () => {
		expect(resizeSpacer('<div class="spacer" style="height:40px"></div>', 60)).toBe('<div class="spacer" style="height:60px"></div>');
		expect(resizeSpacer('<div id="gap" class="spacer" style="height: 40px;"></div>', 20)).toBe('<div id="gap" class="spacer" style="height: 20px;"></div>');
		expect(resizeSpacer('<div class="spacer height-80"></div>', 100)).toBe('<div class="spacer height-100"></div>');
	});

	it('is a spacer row only when the row is one text column holding a spacer', () => {
		const row = createRow([12], 'md', spacerHtml());
		expect(isSpacerRow(row)).toBe(true);
		expect(isSpacerRow({ ...row, cols: [...row.cols, { ...row.cols[0], id: 'c2' }] })).toBe(false);
		expect(isSpacerRow({ ...row, cols: [{ ...row.cols[0], kind: 'raw' }] })).toBe(false);
		expect(isSpacerRow(createRow([12], 'md', '<p>Text</p>'))).toBe(false);
	});

	it('the add row dialog offers a spacer', async () => {
		const root = document.createElement('div');
		document.body.replaceChildren(root);
		const done = layoutDialog({ root, columns: 12 } as unknown as Editor);
		const labels = Array.from(root.querySelectorAll<HTMLLabelElement>('.bf-layout'));
		const spacer = labels.find((l) => l.textContent === 'Spacer')!;
		// The last choice, after the layouts
		expect(labels[labels.length - 1]).toBe(spacer);
		expect(labels).toHaveLength(12);
		spacer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		expect(await done).toBe('spacer');
	});
});
