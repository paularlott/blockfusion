import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { registerBuiltinConverters } from '../src/converters/index';
import { getConverter } from '../src/converters/registry';
import type { Editor } from '../src/editor';
import type { Doc } from '../src/model/types';
import { editColumnHtml, editRowHtml } from '../src/plugins/source';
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

describe('Edit HTML for one row', () => {
	function fake(codeBlocks = true) {
		const root = document.createElement('div');
		document.body.replaceChildren(root);
		const applied: Array<{ label: string; opts: unknown }> = [];
		const focusHandle = vi.fn();
		const ed = {
			root,
			columns: 12,
			field: null,
			doc: {
				rows: [
					{ id: 'r0', kind: 'grid', cols: [{ id: 'c0', kind: 'rich', span: { base: 12 }, html: '<p>Before</p>' }] },
					{ id: 'r1', kind: 'grid', cols: [{ id: 'c1', kind: 'rich', span: { base: 6 }, html: '<p>a</p>' }, { id: 'c2', kind: 'rich', span: { base: 6 }, html: '<p>b</p>' }] },
				],
			} as Doc,
			converter: getConverter('bootstrap5')!,
			codeEditor: textareaCodeEditor,
			options: { codeBlocks, embeds: true },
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
	const submit = (root: HTMLElement, value: string) => {
		root.querySelector('textarea')!.value = value;
		root.querySelector('form')!.requestSubmit();
	};

	it('shows the row with its grid markup, and nothing else', async () => {
		const f = fake();
		const done = editRowHtml(f.ed as unknown as Editor, 'r1');
		const html = f.root.querySelector('textarea')!.value;
		expect(html).toContain('class="row"');
		expect(html).toContain('col-6');
		expect(html).toContain('<p>a</p>');
		expect(html).not.toContain('Before');
		f.root.querySelector<HTMLButtonElement>('.bf-dialog-footer .bf-btn:not(.bf-btn-primary)')!.click();
		await done;
		expect(f.applied).toHaveLength(0);
		expect(f.focusHandle).toHaveBeenCalledWith('row', 'r1');
	});

	it('replaces the row in one step, keeping its id, and may make more rows', async () => {
		const f = fake();
		const done = editRowHtml(f.ed as unknown as Editor, 'r1');
		submit(f.root, '<div class="row"><div class="col-md-4"><p>x</p></div><div class="col-md-8"><p>y</p></div></div><div class="row"><div class="col-12"><p>z</p></div></div>');
		await done;
		expect(f.applied).toHaveLength(1);
		expect(f.applied[0].opts).toMatchObject({ focus: { kind: 'row-handle', id: 'r1' }, announce: 'Row HTML applied: 2 rows' });
		const rows = f.ed.doc.rows;
		expect(rows.map((r) => r.id).slice(0, 2)).toEqual(['r0', 'r1']);
		expect(rows).toHaveLength(3);
		expect(rows[1].cols.map((c) => c.span.md)).toEqual([4, 8]);
		expect(rows[2].cols[0].html).toBe('<p>z</p>');
	});

	it('converts markup from another framework', async () => {
		const f = fake();
		const done = editRowHtml(f.ed as unknown as Editor, 'r1');
		submit(f.root, '<div class="row"><div class="span-t6"><p>x</p></div><div class="span-t6"><p>y</p></div></div>');
		await done;
		expect(f.ed.doc.rows[1].cols).toHaveLength(2);
		expect(f.ed.doc.rows[1].cols[1].html).toBe('<p>y</p>');
	});

	it('refuses an empty row, and new code when code blocks are off', async () => {
		const f = fake(false);
		const done = editRowHtml(f.ed as unknown as Editor, 'r1');
		submit(f.root, '   ');
		await tick();
		expect(f.root.querySelector('.bf-error:not([hidden])')?.textContent).toMatch(/Delete row/);
		submit(f.root, '<div class="row"><div class="col-12"><script>go()</script></div></div>');
		await tick();
		expect(f.root.querySelector('.bf-error:not([hidden])')?.textContent).toMatch(/doesn’t allow/);
		expect(f.applied).toHaveLength(0);
		f.root.querySelector<HTMLButtonElement>('.bf-dialog-footer .bf-btn:not(.bf-btn-primary)')!.click();
		await done;
	});
});

describe('execCommand (CORE-PLAN P8)', () => {
	const root = resolve(__dirname, '../src');
	const files = (dir: string): string[] =>
		readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
	/** Each source file's code, comments left out. */
	const code = new Map<string, string>();
	for (const f of files(root)) code.set(relative(root, f).replace(/\\/g, '/'), readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''));

	it('is used only for the canvas set-up, which changes no content', () => {
		for (const [file, src] of code) {
			const calls = Array.from(src.matchAll(/execCommand\b\s*\(?\s*([^,)]*)/g), (m) => m[1].trim());
			if (file === 'ui/canvas.ts') {
				expect(calls.length, 'execCommand calls in src/ui/canvas.ts').toBeGreaterThan(0);
				for (const c of calls) expect(c, 'src/ui/canvas.ts').toBe("'defaultParagraphSeparator'");
				continue;
			}
			expect(calls, `execCommand in src/${file}: use the editor's primitives (src/edit/dom.ts) instead`).toEqual([]);
		}
	});

	it('nothing asks the browser for formatting state (queryCommandState, queryCommandValue, ...)', () => {
		for (const [file, src] of code) expect(/queryCommand\w*/.test(src), `src/${file}`).toBe(false);
	});

	it('the legacy editing code and the phase flags are gone', () => {
		for (const f of ['edit/flags.ts', 'commands/normalise-legacy.ts', 'commands/text.ts']) expect(code.has(f), f).toBe(false);
		const all = Array.from(code.values()).join('\n');
		for (const name of ['pendingOff', 'typeOutsideStyles', 'commandState', 'blockCommand', 'BLOCK_COMMANDS', 'snapshotSpans', 'tidySpans', 'tidyEdgeSpaces', 'trailingSpaces', 'trailingBreaks', 'looseBreaks', 'normaliseContent', 'authorSpaces', 'semanticInline', 'typingSpot', 'captionBreak', 'quoteEnter', 'materialiseMarks', 'spanSnap', 'flags.']) {
			expect(all.includes(name), name).toBe(false);
		}
	});
});
