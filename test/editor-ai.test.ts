import { afterEach, describe, expect, it, vi } from 'vitest';
import { editorAI, queuedProvider } from '../src/ai';
import { completionsAssistant } from '../src/assistant/completions';
import type { AssistantProvider } from '../src/types';

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('editor AI', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('runs requests one at a time, the editor\'s own included', async () => {
		const order: string[] = [];
		let release!: () => void;
		const provider: AssistantProvider = {
			rewrite: async () => {
				order.push('rewrite start');
				await new Promise<void>((r) => (release = r));
				order.push('rewrite end');
				return 'x';
			},
			complete: async () => {
				order.push('complete');
				return 'y';
			},
		};
		const q = queuedProvider(provider);
		const signal = new AbortController().signal;
		const a = q.rewrite!({ text: 't', task: 'fix', instruction: 'i', format: 'marked', lang: 'en', signal });
		const b = editorAI(q, () => 'en').complete({ prompt: 'p' });
		await tick();
		expect(order).toEqual(['rewrite start']);
		release();
		expect(await a).toBe('x');
		expect(await b).toBe('y');
		expect(order).toEqual(['rewrite start', 'rewrite end', 'complete']);
	});

	it('keeps going after a failed request', async () => {
		let n = 0;
		const q = queuedProvider({ complete: async () => (++n === 1 ? Promise.reject(new Error('no')) : 'ok') });
		const ai = editorAI(q, () => 'en');
		await expect(ai.complete({ prompt: 'a' })).rejects.toThrow('no');
		await expect(ai.complete({ prompt: 'b' })).resolves.toBe('ok');
	});

	it('says what the model can do', async () => {
		const ai = editorAI({ name: 'm', complete: async () => '', describeImage: async () => '', largeContext: true, html: true }, () => 'en');
		expect(ai).toMatchObject({ name: 'm', can: { text: true, images: true, chat: false, long: true, html: true } });
		const none = editorAI({}, () => 'en');
		expect(none.can).toEqual({ text: false, images: false, chat: false, long: false, html: false });
		await expect(none.complete({ prompt: 'x' })).rejects.toThrow('general requests');
	});

	it('completionsAssistant.complete sends the instruction, prompt, JSON format and limit', async () => {
		let sent: Record<string, unknown> = {};
		vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
			sent = JSON.parse(String(init.body));
			return new Response('{"choices":[{"message":{"content":"{\\"title\\":\\"T\\"}"}}]}', { status: 200, headers: { 'Content-Type': 'application/json' } });
		}));
		const reply = await completionsAssistant({ url: '/ai' }).complete!({ system: 'Be brief.', prompt: 'Title?', json: true, maxTokens: 300, signal: new AbortController().signal });
		expect(reply).toBe('{"title":"T"}');
		expect(sent).toMatchObject({ messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Title?' }], response_format: { type: 'json_object' }, max_tokens: 300 });
	});
});
