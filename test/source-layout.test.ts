import { beforeAll, describe, expect, it, vi } from 'vitest';
import { registerBuiltinConverters } from '../src/converters/index';
import { getConverter } from '../src/converters/registry';
import type { Editor } from '../src/editor';
import type { Doc } from '../src/model/types';
import { editColumnHtml } from '../src/plugins/source';
import { textareaCodeEditor } from '../src/ui/code-editor';
import { layoutDialog } from '../src/ui/dialogs/layout';

beforeAll(() => registerBuiltinConverters());

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('add row dialog', () => {
	const fake = () => {
		const root = document.createElement('div');
		document.body.replaceChildren(root);
		return { ed: { root, columns: 12 } as unknown as Editor, root };
	};

	it('adds a layout straight away on double-click, once', async () => {
		const { ed, root } = fake();
		const submit = vi.fn();
		const done = layoutDialog(ed);
		root.querySelector('form')!.addEventListener('submit', submit);
		const label = root.querySelectorAll<HTMLLabelElement>('.bf-layout')[2];
		label.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		label.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		expect(await done).toEqual([4, 4, 4]);
		expect(submit).toHaveBeenCalledTimes(1);
	});

	it('only selects on a single click', async () => {
		const { ed, root } = fake();
		const done = layoutDialog(ed);
		const label = root.querySelectorAll<HTMLLabelElement>('.bf-layout')[1];
		label.click();
		await tick();
		expect(root.querySelector('dialog')).not.toBeNull();
		root.querySelector('form')!.requestSubmit();
		expect(await done).toEqual([6, 6]);
	});
});

describe('Edit HTML for one column', () => {
	function fake(html: string) {
		const root = document.createElement('div');
		document.body.replaceChildren(root);
		const applied: Array<{ label: string; opts: unknown }> = [];
		const focusHandle = vi.fn();
		const ed = {
			root,
			doc: { rows: [{ id: 'r1', kind: 'grid', cols: [{ id: 'c1', kind: 'rich', span: { base: 12 }, html }] }] } as Doc,
			converter: getConverter('bootstrap5')!,
			codeEditor: textareaCodeEditor,
			options: { codeBlocks: true },
			canvas: { focusHandle },
			apply(label: string, fn: (d: Doc) => boolean | void, opts: unknown) {
				const draft = structuredClone(ed.doc);
				if (fn(draft) === false) return false;
				ed.doc = draft;
				applied.push({ label, opts });
				return true;
			},
		};
		return { ed, applied, focusHandle, root };
	}

	it('shows the column indented, applies as one step and goes back to the handle', async () => {
		const f = fake('<h2>Hi</h2><ul><li>a</li></ul>');
		const done = editColumnHtml(f.ed as unknown as Editor, 'c1');
		const ta = f.root.querySelector('textarea')!;
		expect(ta.value).toBe('<h2>Hi</h2>\n<ul><li>a</li></ul>');
		expect(f.root.querySelector('dialog')!.classList.contains('bf-dialog-full')).toBe(true);
		ta.value = '<h2>Hello</h2>\n<p>New</p>\n';
		f.root.querySelector('form')!.requestSubmit();
		await done;
		expect(f.ed.doc.rows[0].cols[0].html).toBe('<h2>Hello</h2><p>New</p>');
		expect(f.applied).toHaveLength(1);
		expect(f.applied[0].opts).toMatchObject({ focus: { kind: 'col-handle', id: 'c1' } });
	});

	it('changes nothing on cancel, and focus goes back to the handle', async () => {
		const f = fake('<p>x</p>');
		const done = editColumnHtml(f.ed as unknown as Editor, 'c1');
		f.root.querySelector<HTMLButtonElement>('.bf-dialog-footer .bf-btn:not(.bf-btn-primary)')!.click();
		await done;
		expect(f.applied).toHaveLength(0);
		expect(f.focusHandle).toHaveBeenCalledWith('col', 'c1');
	});

	it('makes a code column of scripts', async () => {
		const f = fake('<p>x</p>');
		const done = editColumnHtml(f.ed as unknown as Editor, 'c1');
		f.root.querySelector('textarea')!.value = '<script>go()</script>';
		f.root.querySelector('form')!.requestSubmit();
		await done;
		expect(f.ed.doc.rows[0].cols[0]).toMatchObject({ kind: 'raw', html: '<script>go()</script>' });
	});
});
