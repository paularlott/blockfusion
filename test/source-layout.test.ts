import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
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

describe('execCommand (CORE-PLAN P6/P8)', () => {
	const root = resolve(__dirname, '../src');
	const files = (dir: string): string[] =>
		readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []));
	/** Calls per file, comments left out. */
	const calls = new Map<string, string[]>();
	for (const f of files(root)) {
		const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
		const found = Array.from(src.matchAll(/execCommand\(\s*([^,)]+)/g), (m) => m[1].trim());
		if (found.length) calls.set(relative(root, f).replace(/\\/g, '/'), found);
	}
	/**
	 * The legacy paths still in the source, each reached only with its phase
	 * flag off (src/edit/flags.ts): P8 deletes them and this list goes, leaving
	 * the canvas set-up alone.
	 */
	const LEGACY: Record<string, number> = {
		'editor.ts': 4, // cut and paste without the input flag
		'plugins/table.ts': 1, // cut of cells without the input flag
		'commands/image.ts': 1, // insertHTML without the input flag
		'commands/divider.ts': 1, // delete without the input flag
		'commands/block.ts': 1, // list indent without the blocks flag
		'commands/inline.ts': 3, // fontName and removeFormat without the marks flag
		'commands/link.ts': 3, // createLink, insertHTML and unlink without the marks flag
		'commands/text.ts': 1, // exec() without the marks and blocks flags
		'commands/normalise-legacy.ts': 1, // blockCommand without the blocks flag
	};

	it('only the canvas set-up changes no content; every other call is a flagged legacy path', () => {
		for (const [file, list] of calls) {
			if (file === 'ui/canvas.ts') {
				expect(list.every((c) => /^'(defaultParagraphSeparator|styleWithCSS)'$/.test(c))).toBe(true);
				continue;
			}
			expect(LEGACY[file], `execCommand in src/${file}: use the editor's primitives (src/edit/dom.ts) instead`).toBeDefined();
			expect(list.length, `execCommand calls in src/${file}`).toBeLessThanOrEqual(LEGACY[file]);
		}
	});

	it('none in what P6 moved to the primitives: dictation, special characters, the slash menu, the assistant, tables and embeds', () => {
		for (const f of ['plugins/dictation.ts', 'ui/dialogs/specialchar.ts', 'plugins/blocks.ts', 'assistant/tools.ts', 'plugins/assistant.ts', 'ui/embedbar.ts', 'edit/typing.ts']) expect(calls.has(f), f).toBe(false);
		expect(calls.get('plugins/table.ts')?.length ?? 0).toBeLessThanOrEqual(1);
	});
});
