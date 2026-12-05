import { describe, expect, it } from 'vitest';
import { create } from '../src/index';
import type { Editor } from '../src/editor';

const tick = () => new Promise((r) => setTimeout(r, 0));

async function make(opts = {}, value = '<div class="row"><div class="col-md-12"><p>Text</p></div></div>'): Promise<Editor> {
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
	return ed;
}

/** The labels of a row's or column's handle menu. */
function menuLabels(ed: Editor, kind: 'row' | 'col', rowId: string, colId?: string): string[] {
	const btn = document.createElement('button');
	document.body.append(btn);
	ed.openHandleMenu(kind, rowId, colId, btn);
	const labels = Array.from(ed.root.querySelectorAll('[role="menuitem"]')).map((el) => el.textContent ?? '');
	document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
	ed.root.querySelector('.bf-menu')?.remove();
	return labels;
}

const SCRIPT_ROW = '<script>console.log(1)</script>';

describe('codeBlocks option', () => {
	it('is on by default', async () => {
		const ed = await make();
		expect(ed.commands.has('addRaw')).toBe(true);
		expect(ed.commands.has('editRaw')).toBe(true);
		const row = ed.doc.rows[0];
		expect(menuLabels(ed, 'col', row.id, row.cols[0].id).some((l) => l.includes('Convert to HTML code'))).toBe(true);
		ed.destroy();
	});

	it('off: no way to add or edit code, but code in the page stays', async () => {
		const ed = await make({ codeBlocks: false }, `<div class="row"><div class="col-md-12"><p>Text</p></div></div>${SCRIPT_ROW}`);
		expect(ed.commands.has('addRaw')).toBe(false);
		expect(ed.commands.has('editRaw')).toBe(false);
		// The code row is kept, and saved as it was
		expect(ed.doc.rows[1].kind).toBe('raw');
		expect(ed.getHTML()).toContain('console.log(1)');
		// Its box has Preview but no Edit code
		const box = ed.canvas.doc.querySelector('.bf-raw-box')!;
		expect(box.querySelector('[data-bf-raw-edit]')).toBeNull();
		expect(box.textContent).toContain('Preview');
		// Menus: no code actions, and a code row can't be duplicated
		const [text, code] = ed.doc.rows;
		const colMenu = menuLabels(ed, 'col', text.id, text.cols[0].id);
		expect(colMenu.some((l) => l.includes('Convert to HTML code'))).toBe(false);
		const rowMenu = menuLabels(ed, 'row', code.id);
		expect(rowMenu.some((l) => /Edit code|Wrap in row|Duplicate row/.test(l))).toBe(false);
		expect(rowMenu.some((l) => l.includes('Delete row'))).toBe(true);
		ed.destroy();
	});

	it('off: the insert menus and empty page offer no HTML', async () => {
		const ed = await make({ codeBlocks: false }, '');
		expect(ed.canvas.doc.body.textContent).not.toContain('Add HTML');
		ed.destroy();
		const on = await make({}, '');
		expect(on.canvas.doc.body.textContent).toContain('Add HTML');
		on.destroy();
	});

	it('off: blocks with code are not offered', async () => {
		const ed = await make({ codeBlocks: false, defaultBlocks: false });
		ed.addBlocks([
			{ id: 'plain', name: 'Plain', rows: [{ cols: [{ html: '<p>Hi</p>' }] }] },
			{ id: 'script', name: 'Script', rows: [{ raw: SCRIPT_ROW }] },
			{ id: 'html', name: 'HTML', rows: `<div class="row"><div class="col-md-12">${SCRIPT_ROW}</div></div>` },
		]);
		expect(ed.blocks.map((b) => b.id)).toEqual(['plain']);
		ed.destroy();
	});

	it('off: the source view refuses new code but keeps what is there', async () => {
		const ed = await make({ codeBlocks: false }, `<div class="row"><div class="col-md-12"><p>Text</p></div></div>${SCRIPT_ROW}`);
		const before = ed.getHTML();
		ed.exec('source');
		await tick();
		const ta = ed.root.querySelector<HTMLTextAreaElement>('dialog textarea')!;
		const form = ed.root.querySelector<HTMLFormElement>('dialog form')!;
		ta.value = before + '<script>alert(2)</script>';
		form.requestSubmit();
		await tick();
		const err = ed.root.querySelector<HTMLElement>('dialog .bf-error')!;
		expect(err.hidden).toBe(false);
		expect(err.textContent).toMatch(/doesn’t allow HTML or JavaScript/);
		expect(ed.root.querySelector('dialog')).not.toBeNull();
		// Moving the existing code is fine
		ta.value = before.replace('<p>Text</p>', '<p>Changed</p>');
		form.requestSubmit();
		await tick();
		await tick();
		expect(ed.root.querySelector('dialog')).toBeNull();
		expect(ed.getHTML()).toContain('Changed');
		expect(ed.getHTML()).toContain('console.log(1)');
		ed.destroy();
	});
});

describe('htmlSource option', () => {
	it('on by default: the source button and Edit HTML…', async () => {
		const ed = await make();
		expect(ed.commands.has('source')).toBe(true);
		const row = ed.doc.rows[0];
		expect(menuLabels(ed, 'col', row.id, row.cols[0].id).some((l) => l.includes('Edit HTML'))).toBe(true);
		// The row menu has it too, before Row settings…
		const rowMenu = menuLabels(ed, 'row', row.id);
		const at = rowMenu.findIndex((l) => l.includes('Edit HTML'));
		expect(at).toBeGreaterThanOrEqual(0);
		expect(rowMenu[at + 1]).toContain('Row settings');
		ed.destroy();
	});

	it('off: neither', async () => {
		const ed = await make({ htmlSource: false });
		expect(ed.commands.has('source')).toBe(false);
		expect(ed.commands.has('columnHtml')).toBe(false);
		expect(ed.root.querySelector('.bf-toolbar [data-id="source"]')).toBeNull();
		const row = ed.doc.rows[0];
		expect(menuLabels(ed, 'col', row.id, row.cols[0].id).some((l) => l.includes('Edit HTML'))).toBe(false);
		expect(ed.commands.has('rowHtml')).toBe(false);
		expect(menuLabels(ed, 'row', row.id).some((l) => l.includes('Edit HTML'))).toBe(false);
		ed.destroy();
	});
});

describe('Insert menu items from plugins', () => {
	it('come after a divider, sorted, greyed out while their command is disabled', async () => {
		const ed = await make();
		let enabled = true;
		ed.registerCommand({ id: 'x-b', label: 'B', run: () => {} });
		ed.registerCommand({ id: 'x-a', label: 'A', isEnabled: () => enabled, run: () => {} });
		ed.addInsertItem({ id: 'b', label: 'Second…', command: 'x-b', order: 20 });
		ed.addInsertItem({ id: 'a', label: 'First…', command: 'x-a', order: 10 });
		ed.addInsertItem({ id: 'gone', label: 'Missing', command: 'nope' });
		const labels = () => {
			(ed.root.querySelector('.bf-toolbar [data-id="insert"]') as HTMLElement).click();
			const out = Array.from(ed.root.querySelectorAll('.bf-menu > *')).map((el) => (el.getAttribute('role') === 'separator' ? '--' : (el.querySelector('.bf-menu-label')?.textContent ?? '') + (el.getAttribute('aria-disabled') === 'true' ? ' (off)' : '')));
			ed.root.querySelector('.bf-menu')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			ed.root.querySelector('.bf-menu')?.remove();
			return out;
		};
		const mine = () => labels().filter((l) => /^(First|Second|Missing)/.test(l ?? ''));
		// After the divider that follows the built-in items, sorted by order
		expect(labels()).toContain('--');
		expect(mine()).toEqual(['First…', 'Second…']);
		enabled = false;
		expect(mine()).toEqual(['First… (off)', 'Second…']);
		ed.destroy();
	});
});

describe('codeBlocks off and iframes', () => {
	it('the source view refuses an iframe from a site that is not allowed, but takes an allowed video', async () => {
		const ed = await make({ codeBlocks: false });
		const submit = async (html: string) => {
			ed.exec('source');
			await tick();
			const ta = ed.root.querySelector<HTMLTextAreaElement>('dialog textarea')!;
			ta.value = html;
			ed.root.querySelector<HTMLFormElement>('dialog form')!.requestSubmit();
			await tick();
			await tick();
			const err = ed.root.querySelector<HTMLElement>('dialog .bf-error');
			const refused = !!err && !err.hidden;
			ed.root.querySelector('dialog')?.querySelector<HTMLButtonElement>('button[type="button"]')?.click();
			await tick();
			return refused;
		};
		expect(await submit('<div class="row"><div class="col-md-12"><iframe src="https://evil.example/x" title="x"></iframe></div></div>')).toBe(true);
		expect(await submit('<div class="row"><div class="col-md-12"><div class="ratio ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/abc123def45" title="A video"></iframe></div></div></div>')).toBe(false);
		ed.destroy();
	});
});
