/**
 * The editor's AI, for the host page: the model the editor is set up with
 * (in the browser or on a server), what it can do, and general requests to
 * it. A CMS uses it for jobs of its own, such as suggesting a post's title or
 * meta description, so the whole page works with one model and one setup.
 *
 * Requests run one at a time, the editor's own included: an in-browser model
 * runs one job at a time, and a server gets no burst from one page.
 */
import type { AssistantProgress, AssistantProvider } from './types';

export interface EditorAI {
	/** The model's or service's name, if the page wants to show it. */
	readonly name: string;
	/**
	 * What the model can be asked:
	 * - text: complete() (general requests)
	 * - images: describeImage()
	 * - chat: the editor's chat (page changes through tools)
	 * - long: it takes long prompts and is likely to follow a JSON instruction (a server model)
	 * - html: it reads and writes HTML well
	 */
	readonly can: { text: boolean; images: boolean; chat: boolean; long: boolean; html: boolean };
	/** A general request; resolves with the reply's text. */
	complete(req: {
		system?: string;
		prompt: string;
		json?: boolean;
		maxTokens?: number;
		signal?: AbortSignal;
		onToken?(text: string): void;
		onProgress?(p: AssistantProgress): void;
	}): Promise<string>;
	/** Alt text for an image: its address, and the file when the page has it. */
	describeImage(req: { src: string; image?: Blob | null; lang?: string; signal?: AbortSignal; onProgress?(p: AssistantProgress): void }): Promise<string>;
}

/**
 * The provider with every request queued behind the one before: the editor
 * uses this copy, so its own requests and the host's never run together.
 */
export function queuedProvider(provider: AssistantProvider): AssistantProvider {
	let tail: Promise<unknown> = Promise.resolve();
	const queue = <T>(job: () => Promise<T>): Promise<T> => {
		const run = tail.then(job, job);
		tail = run.catch(() => undefined);
		return run;
	};
	const out: AssistantProvider = { ...provider };
	for (const key of ['complete', 'rewrite', 'describeImage', 'chat'] as const) {
		const fn = provider[key] as ((req: never) => Promise<unknown>) | undefined;
		if (fn) (out as Record<string, unknown>)[key] = (req: never) => queue(() => fn.call(provider, req));
	}
	return out;
}

/** The host's view of a (queued) provider. */
export function editorAI(provider: AssistantProvider, lang: () => string): EditorAI {
	const signal = (s?: AbortSignal) => s ?? new AbortController().signal;
	return {
		name: provider.name ?? 'the assistant',
		can: {
			text: !!provider.complete,
			images: !!provider.describeImage,
			chat: !!provider.chat,
			long: !!provider.largeContext,
			html: !!provider.html,
		},
		complete: (req) => {
			if (!provider.complete) return Promise.reject(new Error('This assistant does not take general requests.'));
			return provider.complete({ ...req, signal: signal(req.signal) });
		},
		describeImage: (req) => {
			if (!provider.describeImage) return Promise.reject(new Error('This assistant does not describe images.'));
			return provider.describeImage({ src: req.src, image: req.image ?? null, lang: req.lang ?? lang(), signal: signal(req.signal), onProgress: req.onProgress });
		},
	};
}
