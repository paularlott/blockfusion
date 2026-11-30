/**
 * Draft recovery (the `drafts` option, docs/drafts.md). Unsaved changes are
 * written as a draft while the author works, and offered back the next time
 * the same document opens: after a crash, a closed tab or a failed save.
 *
 * Two modes, and only these (a security requirement: the next person on a
 * shared computer must not be able to read a draft):
 * - local: AES-256-GCM ciphertext in IndexedDB; the key comes from the
 *   host's authenticated backend through `getKey` and is kept only in this
 *   closure, never stored, logged or put on the editor or window;
 * - store: the host's own `store` hooks; nothing goes into the browser.
 * Anything missing (no key, no WebCrypto, no IndexedDB) turns drafts off.
 * There is no plaintext, sessionStorage or browser-made-key fallback.
 */
import { loadHTML } from '../converters/convert';
import type { Editor } from '../editor';
import type { DraftPayload, DraftsOptions, EditorOptions, Plugin } from '../types';
import { deepActiveElement, openDialog } from '../ui/dialog';
import { confirmDialog } from '../ui/dialogs/confirm';
import { h } from '../ui/dom';
import { checkPayload, deleteRecord, getRecord, hashHex, importDraftKey, localAvailable, MAX_TTL, openDraft, putRecord, sealDraft, sweepExpired } from './drafts-store';

/** Default time a draft is kept: 7 days, in seconds. */
export const DEFAULT_TTL = 7 * 24 * 60 * 60;
/** While changes continue, a draft is written at least this often (ms). */
export const DRAFT_CEILING = 15_000;

type State = 'starting' | 'on' | 'pending' | 'off';

/** The drafts plugin; builtinPlugins adds it only when the option is set. */
export function draftsPlugin(opts: Pick<EditorOptions, 'drafts'>): Plugin {
	return { id: 'drafts', install: (editor) => installDrafts(editor, opts.drafts) };
}

function installDrafts(editor: Editor, cfg: DraftsOptions | false | undefined): void | (() => void) {
	if (!cfg) return;
	const id = typeof cfg.id === 'string' ? cfg.id : '';
	const s = cfg.store;
	const store = s && typeof s.load === 'function' && typeof s.save === 'function' && typeof s.remove === 'function' ? s : null;
	const getKey = !store && typeof cfg.getKey === 'function' ? cfg.getKey : null;
	if (!id || (!store && !getKey)) {
		console.warn('BlockFusion: the drafts option needs an id and either getKey or store. Draft recovery is off.');
		return;
	}
	// A browser may put the form's last values back on reload (Firefox) or Back (Safari): that hands the
	// editor unsaved text as if it were saved, so the draft would look saved and be deleted. Only
	// autocomplete="off" on the form, in the server's markup, stops it in every browser.
	const form = editor.root.closest('form');
	if (form && form.getAttribute('autocomplete') !== 'off')
		console.warn('BlockFusion: put autocomplete="off" on the editor\'s <form> (in the page markup) for draft recovery. See docs/drafts.md.');
	const ttl = Math.min(MAX_TTL, typeof cfg.ttl === 'number' && cfg.ttl > 0 ? cfg.ttl : DEFAULT_TTL) * 1000;
	const debounce = typeof cfg.debounce === 'number' && cfg.debounce >= 0 ? Math.min(cfg.debounce, DRAFT_CEILING) : 2000;

	let state: State = 'starting';
	// The key: only ever in these two variables, dropped on destroy and on a back/forward restore
	let key: CryptoKey | null = null;
	let keyRequest: Promise<CryptoKey | null> | null = null;
	let keyEpoch = 0;
	let baseline = editor.getHTML();
	let baseHash = hashHex(baseline);
	let dirty = false;
	let timer = 0;
	let ceiling = 0;
	let queue: Promise<unknown> = Promise.resolve();
	let notice: HTMLElement | null = null;
	let closePrompt: (() => void) | null = null;
	// clear() was called: a draft found while starting up is no longer offered
	let cleared = false;
	let destroyed = false;

	const stopTimers = () => {
		clearTimeout(timer);
		clearTimeout(ceiling);
		timer = ceiling = 0;
	};

	/** Off for this page load; the host hears why (never what the draft held). */
	const fail = (reason: string) => {
		if (state === 'off') return;
		state = 'off';
		stopTimers();
		key = null;
		keyRequest = null;
		removeNotice();
		editor.emit('drafterror', { reason });
	};

	/** The key, fetched once a page load (and again after a back/forward restore). */
	const fetchKey = (): Promise<CryptoKey | null> => {
		if (state === 'off' || !getKey) return Promise.resolve(null);
		if (key) return Promise.resolve(key);
		if (!keyRequest) {
			const epoch = keyEpoch;
			keyRequest = (async () => {
				let k: CryptoKey | null = null;
				try {
					k = await importDraftKey(await getKey());
				} catch {
					k = null;
				}
				if (epoch !== keyEpoch) return null;
				if (!k) {
					fail('no-key');
					return null;
				}
				key = k;
				return k;
			})();
		}
		return keyRequest;
	};

	// Drafts can't be kept just now (an expired session, the server down): say so once, clearly,
	// and again only after a write has worked in between
	let failing = false;
	const NOTICE = 'bf-draft-failed';
	const failed = (err: unknown) => {
		dirty = true;
		editor.emit('drafterror', { reason: 'storage' });
		if (failing) return;
		failing = true;
		const own = err && typeof (err as { userMessage?: unknown }).userMessage === 'string' ? (err as { userMessage: string }).userMessage.trim() : '';
		editor.notify(own || "Your changes can't be kept as a draft just now. Save your work as soon as you can.", 'error', { key: NOTICE });
	};
	const recovered = () => {
		if (!failing) return;
		failing = false;
		editor.clearNotices(NOTICE);
		editor.announce('Drafts are being kept again.');
	};

	/** Run storage work one at a time, in order. */
	const enqueue = (fn: () => Promise<void>): Promise<void> => {
		const next = queue.then(fn).catch(failed);
		queue = next;
		return next;
	};

	const removeDraft = async () => {
		if (store) await store.remove(id);
		else await deleteRecord(id);
	};

	const write = async () => {
		if (state !== 'on') return;
		dirty = false;
		const html = editor.getHTML();
		if (html === baseline) return removeDraft();
		const payload: DraftPayload = { v: 1, html, converter: editor.converter.id, savedAt: Date.now(), base: await baseHash };
		if (store) {
			await store.save(id, payload);
		} else {
			const k = await fetchKey();
			if (!k || state !== 'on') {
				dirty = (state as State) !== 'off';
				return;
			}
			await putRecord(await sealDraft(k, id, payload, payload.savedAt + ttl));
		}
		recovered();
		editor.emit('draftsave', { savedAt: payload.savedAt });
	};

	const flushNow = (): Promise<void> => {
		stopTimers();
		if (!dirty || state !== 'on') return queue.then(() => {});
		return enqueue(write);
	};

	/** A change: write after `debounce` quiet ms, and at least every 15 s while changes continue. */
	const schedule = () => {
		dirty = true;
		if (state !== 'on') return;
		if (getKey && !key) void fetchKey();
		clearTimeout(timer);
		timer = window.setTimeout(flushNow, debounce);
		if (!ceiling) ceiling = window.setTimeout(flushNow, DRAFT_CEILING);
	};

	const resume = () => {
		if (state === 'off') return;
		state = 'on';
		if (dirty) schedule();
	};

	const when = (t: number) => {
		try {
			return new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
		} catch {
			return new Date(t).toLocaleString();
		}
	};

	/** The draft's HTML as the current converter writes it, to compare with the loaded content. */
	const sameAsLoaded = (d: DraftPayload) => {
		if (d.html === baseline) return true;
		try {
			return editor.converter.render(loadHTML(d.html, editor.converter), { rawMarkers: editor.options.rawMarkers }) === baseline;
		} catch {
			return false;
		}
	};

	const restore = (d: DraftPayload) => {
		removeNotice();
		editor.setHTML(d.html, { label: 'Restore unsaved changes' });
		dirty = false;
		resume();
		editor.announce('Unsaved changes restored. Undo to go back.');
		// Into the text, unless the author is in another dialog still open (the prompt came up over it)
		if (!inDialog()) editor.focusCanvas();
		editor.emit('draftrestore', { savedAt: d.savedAt });
	};

	const inDialog = () => !!deepActiveElement()?.closest('dialog[open]');

	const focusLost = () => {
		const a = deepActiveElement();
		return !a || a === document.body || !a.isConnected;
	};

	const discard = async () => {
		removeNotice();
		await enqueue(removeDraft);
		editor.announce('Unsaved changes discarded');
		editor.emit('draftdiscard', {});
		if (focusLost()) editor.focusCanvas();
		resume();
	};

	const confirmDiscard = (d: DraftPayload) =>
		confirmDialog(editor, {
			title: 'Discard unsaved changes?',
			message: `The changes from ${when(d.savedAt)} will be deleted. This can't be undone.`,
			confirmLabel: 'Discard',
		});

	function removeNotice() {
		if (!notice) return;
		const hadFocus = notice.contains(document.activeElement);
		notice.remove();
		notice = null;
		if (hadFocus && editor.root.isConnected) editor.focusCanvas();
	}

	const showNotice = (d: DraftPayload) => {
		removeNotice();
		const restoreBtn = h('button', { type: 'button', className: 'bf-btn bf-btn-primary', onclick: () => restore(d) }, 'Restore');
		const discardBtn = h(
			'button',
			{
				type: 'button',
				className: 'bf-btn bf-btn-danger',
				onclick: async () => {
					if (await confirmDiscard(d)) void discard();
				},
			},
			'Discard…',
		);
		notice = h(
			'div',
			{ className: 'bf-draft-notice', role: 'region', 'aria-label': 'Unsaved changes' },
			h('p', { className: 'bf-draft-notice-text' }, `Unsaved changes from ${when(d.savedAt)} are kept. New changes aren't saved as a draft until you restore or discard them.`),
			h('div', { className: 'bf-draft-notice-actions' }, restoreBtn, discardBtn),
		);
		editor.root.prepend(notice);
		editor.announce(`Unsaved changes from ${when(d.savedAt)} are kept. Restore or discard them above the toolbar.`);
		return restoreBtn;
	};

	/**
	 * Wait until none of the editor's dialogs is open. A dialog the author
	 * has open (Insert › Table…, a link, the HTML source) works on the page as
	 * it is, with the caret it remembers; restoring under it would replace that
	 * page, so the prompt waits its turn instead of coming up over it.
	 */
	const noDialogOpen = () =>
		new Promise<void>((resolve) => {
			const open = () => !!editor.root.querySelector('dialog[open]');
			if (!open()) return resolve();
			const done = () => {
				mo.disconnect();
				closePrompt = null;
				resolve();
			};
			const mo = new MutationObserver(() => !open() && done());
			mo.observe(editor.root, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
			// Cleared or destroyed meanwhile: stop waiting (the caller sees the state)
			closePrompt = done;
		});

	/** Ask what to do with a draft. Writing stays suspended until the author chooses. */
	const prompt = async (d: DraftPayload): Promise<void> => {
		state = 'pending';
		const changedSince = d.base !== (await baseHash);
		if (state !== 'pending' || destroyed) return;
		await noDialogOpen();
		if (state !== 'pending' || destroyed) return;
		const before = deepActiveElement();
		let choice: 'discard' | 'gone' | null = null;
		const ok = await openDialog(editor.root, {
			title: 'Restore your unsaved changes?',
			description: `Changes from ${when(d.savedAt)} were not saved.` + (changedSince ? ' The page has been saved since then; restoring will replace the current content.' : ''),
			body: [],
			submitLabel: 'Restore',
			cancelLabel: 'Not now',
			extra: [
				{
					label: 'Discard…',
					danger: true,
					onClick: (close) => {
						choice = 'discard';
						close(false);
					},
				},
			],
			onReady: (close) => {
				closePrompt = () => {
					choice = 'gone';
					close(false);
				};
				// Start on Restore, the safe choice (it can be undone)
				const dlg = (document.activeElement as HTMLElement | null)?.closest('dialog');
				dlg?.querySelector<HTMLElement>('button[type="submit"]')?.focus();
			},
		});
		closePrompt = null;
		if (choice === 'gone' || state !== 'pending') return;
		if (ok) return restore(d);
		if (choice === 'discard') {
			if (await confirmDiscard(d)) return discard();
			return prompt(d);
		}
		// Not now (or Escape): keep the draft, say so above the toolbar
		const first = showNotice(d);
		if (!before || before === document.body || !before.isConnected) first.focus();
	};

	const start = async () => {
		if (!store && !localAvailable()) return fail('unavailable');
		const found: { draft: DraftPayload | null } = { draft: null };
		await enqueue(async () => {
			if (state === 'off') return;
			if (store) {
				const got = await store.load(id);
				found.draft = got == null ? null : checkPayload(got);
				if (got != null && !found.draft) editor.emit('drafterror', { reason: 'unreadable' });
				if (found.draft && found.draft.savedAt + ttl < Date.now()) {
					await store.remove(id);
					found.draft = null;
				}
			} else {
				// Expired records go first, whatever their id, without a key
				await sweepExpired();
				const rec = await getRecord(id);
				if (rec === undefined) return;
				const k = await fetchKey();
				if (!k) return;
				try {
					found.draft = await openDraft(k, id, rec);
				} catch {
					// The wrong key (rotated at logout), an altered or planted record: delete it, say nothing
					await deleteRecord(id);
					editor.emit('drafterror', { reason: 'unreadable' });
				}
			}
			if (found.draft && sameAsLoaded(found.draft)) {
				await removeDraft();
				found.draft = null;
			}
		}).catch(() => fail('unavailable'));
		if (state === 'off' || destroyed) return;
		if (found.draft && !cleared) await prompt(found.draft);
		else resume();
	};

	const onVisibility = () => {
		if (document.visibilityState === 'hidden' && dirty) void flushNow();
	};
	// Back/forward cache: the page may be shown again after a logout, so ask for the key again
	const onPageShow = (e: PageTransitionEvent) => {
		if (!e.persisted || !getKey || state === 'off') return;
		const had = key || keyRequest;
		key = null;
		keyRequest = null;
		keyEpoch++;
		if (had) void fetchKey();
	};
	const offChange = editor.on('change', schedule);
	document.addEventListener('visibilitychange', onVisibility);
	window.addEventListener('pageshow', onPageShow);

	editor.drafts = Object.freeze({
		/** Delete this editor's draft: call it once the host has saved the content. */
		clear: (): Promise<void> => {
			cleared = true;
			stopTimers();
			dirty = false;
			baseline = editor.getHTML();
			baseHash = hashHex(baseline);
			closePrompt?.();
			removeNotice();
			if (state === 'pending') state = 'on';
			if (!store && !globalThis.indexedDB) return Promise.resolve();
			return enqueue(removeDraft);
		},
		/** Write the draft now. */
		flush: (): Promise<void> => {
			if (state !== 'on') return Promise.resolve();
			dirty = true;
			return flushNow();
		},
	});

	// After ready (plugins install before editor.ready exists), in a task of its own
	// so a host listening from `await editor.ready` hears every event
	let startTimer = 0;
	const offReady = editor.on('ready', () => {
		offReady();
		startTimer = window.setTimeout(() => void start(), 0);
	});

	return () => {
		destroyed = true;
		clearTimeout(startTimer);
		offReady();
		offChange();
		document.removeEventListener('visibilitychange', onVisibility);
		window.removeEventListener('pageshow', onPageShow);
		closePrompt?.();
		const last = flushNow();
		void last.finally(() => {
			state = 'off';
			key = null;
			keyRequest = null;
		});
	};
}
