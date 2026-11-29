import { describe, expect, it, vi } from 'vitest';
import { runPageTool } from '../src/assistant/tools';
import { chatPanel, progressReporter } from '../src/plugins/assistant';
import type { Editor } from '../src/editor';
import type { AssistantProvider } from '../src/types';

const tick = () => new Promise((r) => setTimeout(r, 0));

/** An editor stand-in for the chat: an empty page, apply() records its options. */
function fakeEditor(provider: AssistantProvider) {
	const applied: Array<{ label: string; opts: unknown }> = [];
	const ed = {
		assistant: provider,
		doc: { rows: [] as unknown[] },
		columns: 12,
		options: { breakpoint: 'md' },
		activeRow: null as string | null,
		activeCol: null,
		canvas: {
			doc: document,
			range: null,
			saveSelection: vi.fn(),
			// A column's content element, knowing its row (for onCanvasFocus below)
			content: (id: string) => {
				const row = (ed.doc.rows as Array<{ id: string; cols: Array<{ id: string }> }>).find((r) => r.cols.some((c) => c.id === id));
				if (!row) return null;
				const el = document.createElement('div');
				el.setAttribute('data-bf-content', id);
				el.dataset.row = row.id;
				return el;
			},
		},
		on: () => () => {},
		announce: vi.fn(),
		notify: vi.fn(),
		undo: vi.fn(),
		onCanvasFocus: (el: HTMLElement) => {
			ed.activeRow = el.dataset.row ?? null;
		},
		apply(label: string, fn: (d: unknown) => void, opts: unknown) {
			applied.push({ label, opts });
			fn(ed.doc);
			return true;
		},
	};
	return { ed: ed as unknown as Editor, applied, announce: ed.announce };
}

function mount(provider: AssistantProvider) {
	const f = fakeEditor(provider);
	const box = document.createElement('div');
	document.body.replaceChildren(box);
	chatPanel(f.ed).render(box, f.ed);
	const q = <T extends Element>(s: string) => box.querySelector(s) as T;
	return { ...f, box, log: q<HTMLElement>('.bf-chat-log'), input: q<HTMLTextAreaElement>('textarea'), send: q<HTMLButtonElement>('button[type="submit"]') };
}

describe('assistant chat accessibility', () => {
	it('keeps a streaming reply out of the live log, then adds the whole reply once', async () => {
		let finish!: () => void;
		const provider: AssistantProvider = {
			chat: async ({ onToken }) => {
				onToken?.('Hello ');
				onToken?.('there.');
				await new Promise<void>((r) => (finish = r));
				return { text: 'Hello there.', calls: [] };
			},
		};
		const { log, input, send } = mount(provider);
		input.value = 'Hi';
		send.focus();
		send.closest('form')!.requestSubmit();
		await tick();
		const streaming = log.querySelector('.bf-chat-assistant')!;
		expect(streaming.getAttribute('aria-hidden')).toBe('true');
		expect(streaming.textContent).toContain('Hello there.');
		finish();
		await tick();
		const replies = log.querySelectorAll('.bf-chat-assistant');
		expect(replies).toHaveLength(1);
		expect(replies[0]).not.toBe(streaming);
		expect(replies[0].hasAttribute('aria-hidden')).toBe(false);
		expect(replies[0].textContent).toBe('Assistant: Hello there.');
	});

	it('turns Send into Stop and back without moving focus', async () => {
		let finish!: () => void;
		const provider: AssistantProvider = {
			chat: ({ signal }) =>
				new Promise((resolve, reject) => {
					finish = () => resolve({ text: 'Yes.', calls: [] });
					signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')));
				}),
		};
		const { input, send, log } = mount(provider);
		input.value = 'One';
		send.focus();
		send.closest('form')!.requestSubmit();
		await tick();
		expect(send.textContent).toBe('Stop');
		expect(document.activeElement).toBe(send);
		finish();
		await tick();
		expect(send.textContent).toBe('Send');
		expect(document.activeElement).toBe(send);

		// Stop is the same button: a click stops the request
		input.value = 'Stop me';
		send.closest('form')!.requestSubmit();
		await tick();
		send.click();
		await tick();
		expect(log.lastElementChild?.textContent).toBe('Stopped.');
		expect(send.textContent).toBe('Send');

		// The author moves on while it works: focus stays there
		const elsewhere = document.createElement('button');
		document.body.append(elsewhere);
		input.value = 'Two';
		send.closest('form')!.requestSubmit();
		await tick();
		elsewhere.focus();
		finish();
		await tick();
		expect(document.activeElement).toBe(elsewhere);
	});

	it('says each change once, in the log, without moving focus', async () => {
		let round = 0;
		const provider: AssistantProvider = {
			chat: async () => (round++ ? { text: 'Done.', calls: [] } : { text: '', calls: [{ name: 'add_row', arguments: { columns: 2 } }] }),
		};
		const { input, send, log, applied } = mount(provider);
		input.value = 'Add a row';
		input.focus();
		send.closest('form')!.requestSubmit();
		await tick();
		await tick();
		expect(applied).toHaveLength(1);
		expect(applied[0].opts).toEqual({ announce: '' });
		expect(log.querySelector('.bf-chat-note')?.textContent).toContain('Added row 1');
		expect(document.activeElement).toBe(input);
	});
});

describe('page tools', () => {
	it('adds rows in order in one request: each new row becomes the current one', async () => {
		let round = 0;
		const provider: AssistantProvider = {
			chat: async () =>
				round++
					? { text: 'Done.', calls: [] }
					: { text: '', calls: [{ name: 'add_row', arguments: { columns: 2 } }, { name: 'add_row', arguments: { columns: 3 } }] },
		};
		const { ed, input, send } = mount(provider);
		ed.doc.rows.push({ id: 'r0', kind: 'grid', cols: [{ id: 'c0', kind: 'rich', span: { base: 12 }, html: '' }] } as never);
		(ed as { activeRow: string | null }).activeRow = 'r0';
		input.value = 'Two rows';
		send.closest('form')!.requestSubmit();
		await tick();
		await tick();
		expect(ed.doc.rows.map((r) => r.cols.length)).toEqual([1, 2, 3]);
	});

	it('announce unless the caller reports the change itself', () => {
		const { ed, applied } = fakeEditor({});
		runPageTool(ed, { name: 'add_row', arguments: { columns: 1 } });
		runPageTool(ed, { name: 'add_row', arguments: { columns: 1 } }, undefined, { announce: false });
		expect(applied.map((a) => a.opts)).toEqual([{ announce: 'Row added' }, { announce: '' }]);
	});
});

describe('progressReporter', () => {
	it('shows every update but reads out only the start, each quarter and every 10 seconds', () => {
		const status = document.createElement('p');
		let now = 0;
		const report = progressReporter(status, () => now);
		const spoken = () => status.querySelector('.bf-sr-only')!.textContent;
		const shown = () => status.querySelector('[aria-hidden="true"]')!.textContent;
		report({ text: 'Loading', progress: 0.01 });
		expect(spoken()).toBe('Loading (1%)');
		now = 1000;
		report({ text: 'Loading', progress: 0.1 });
		expect(shown()).toBe('Loading (10%)');
		expect(spoken()).toBe('Loading (1%)');
		now = 2000;
		report({ text: 'Loading', progress: 0.26 });
		expect(spoken()).toBe('Loading (26%)');
		now = 5000;
		report({ text: 'Loading', progress: 0.3 });
		expect(spoken()).toBe('Loading (26%)');
		now = 12000;
		report({ text: 'Loading', progress: 0.31 });
		expect(spoken()).toBe('Loading (31%)');
		now = 13000;
		report({ text: 'Ready', progress: 1 });
		expect(spoken()).toBe('Ready (100%)');
		// Something else writing to the line starts afresh
		status.textContent = 'Working…';
		report({ text: 'Loading', progress: 0.5 });
		expect(spoken()).toBe('Loading (50%)');
	});
});
