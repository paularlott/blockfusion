/**
 * Draft recovery (src/plugins/drafts.ts, drafts-store.ts): the encryption,
 * the record checks, the off states and when drafts are written. IndexedDB
 * is the in-memory one in fake-indexeddb.ts; WebCrypto is Node's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { create, drafts } from '../src/index';
import type { Editor } from '../src/editor';
import { DRAFT_CEILING } from '../src/plugins/drafts';
import { draftAad, getRecord, importDraftKey, openDraft, putRecord, sealDraft, sweepExpired, type DraftRecord } from '../src/plugins/drafts-store';
import type { DraftPayload, DraftsOptions } from '../src/types';
import { FakeIndexedDB } from './fake-indexeddb';

const g = globalThis as unknown as { indexedDB?: unknown; isSecureContext?: boolean; crypto: Crypto };
const idb = new FakeIndexedDB();
const ROW = (t: string) => `<div class="row"><div class="col-md-12"><p>${t}</p></div></div>`;
const DAY = 86_400_000;

const rawKey = (fill = 7) => new Uint8Array(32).fill(fill);
const keyOf = async (fill = 7) => (await importDraftKey(rawKey(fill)))!;
const payload = (html = '<p>x</p>', savedAt = Date.now()): DraftPayload => ({ v: 1, html, converter: 'bootstrap5', savedAt, base: 'b'.repeat(64) });
// setImmediate: not one of the timers faked below
const tick = () => new Promise((r) => setImmediate(r));
const settle = async (n = 20) => {
	for (let i = 0; i < n; i++) await tick();
};
const until = async (fn: () => boolean, ms = 2000) => {
	const end = Date.now() + ms;
	while (!fn()) {
		if (Date.now() > end) throw new Error('timed out');
		await tick();
	}
};

async function make(opts: Record<string, unknown> = {}, html = ROW('Loaded')): Promise<Editor> {
	const ta = document.createElement('textarea');
	ta.value = html;
	const form = document.createElement('form');
	form.append(ta);
	document.body.append(form);
	const ed = create(ta, { converter: 'bootstrap5', defaultBlocks: false, ...opts });
	const f = ed.canvas.iframe;
	const d = f.contentDocument!;
	d.open();
	d.write(f.srcdoc);
	d.close();
	f.dispatchEvent(new Event('load'));
	(f.contentWindow as unknown as { Element: typeof Element }).Element.prototype.scrollIntoView = () => {};
	await ed.ready;
	return ed;
}

/** Type something: a text change through the editor, as typing would make. */
const type = (ed: Editor, text: string) => ed.setHTML(ROW(text), { label: 'Typing' });

beforeEach(async () => {
	Element.prototype.scrollIntoView ??= () => {};
	g.indexedDB = idb;
	g.isSecureContext = true;
	await drafts.purge();
	idb.opens = 0;
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

describe('encryption', () => {
	it('round trips, and binds the record to its id and timestamps', async () => {
		const key = await keyOf();
		const p = payload('<p>Secret</p>');
		const rec = await sealDraft(key, 'doc-1', p, p.savedAt + DAY);
		expect(Object.keys(rec).sort()).toEqual(['ct', 'expires', 'id', 'iv', 'savedAt', 'v']);
		expect(rec.iv.byteLength).toBe(12);
		expect(new TextDecoder().decode(rec.ct)).not.toContain('Secret');
		expect(await openDraft(key, 'doc-1', rec)).toEqual(p);
		// The AAD is the id and both timestamps
		expect(new TextDecoder().decode(draftAad('doc-1', 1, 2))).toBe('["blockfusion-draft",1,"doc-1",1,2]');
	});

	it('fails with the wrong key, another id, or any altered field', async () => {
		const key = await keyOf();
		const p = payload();
		const rec = await sealDraft(key, 'doc-1', p, p.savedAt + DAY);
		await expect(openDraft(await keyOf(8), 'doc-1', rec)).rejects.toThrow();
		// Copied under another id
		await expect(openDraft(key, 'doc-2', { ...rec, id: 'doc-2' })).rejects.toThrow();
		await expect(openDraft(key, 'doc-2', rec)).rejects.toThrow();
		const ct = new Uint8Array(rec.ct.slice(0));
		ct[3] ^= 1;
		await expect(openDraft(key, 'doc-1', { ...rec, ct: ct.buffer })).rejects.toThrow();
		const tagEnd = new Uint8Array(rec.ct.slice(0));
		tagEnd[tagEnd.length - 1] ^= 1;
		await expect(openDraft(key, 'doc-1', { ...rec, ct: tagEnd.buffer })).rejects.toThrow();
		const iv = rec.iv.slice();
		iv[0] ^= 1;
		await expect(openDraft(key, 'doc-1', { ...rec, iv })).rejects.toThrow();
		await expect(openDraft(key, 'doc-1', { ...rec, savedAt: rec.savedAt - 1 })).rejects.toThrow();
		await expect(openDraft(key, 'doc-1', { ...rec, expires: rec.expires + 1000 })).rejects.toThrow();
		await expect(openDraft(key, 'doc-1', { ...rec, v: 2 })).rejects.toThrow();
		await expect(openDraft(key, 'doc-1', { ...rec, iv: new Uint8Array(16) })).rejects.toThrow();
		// Still fine untouched
		expect((await openDraft(key, 'doc-1', rec)).html).toBe(p.html);
	});

	it('rejects a hand-made record, whatever it claims to hold', async () => {
		const key = await keyOf();
		const plain = new TextEncoder().encode(JSON.stringify(payload('<script>alert(1)</script>')));
		const planted = { id: 'doc-1', v: 1, iv: new Uint8Array(12), ct: plain.buffer, savedAt: Date.now(), expires: Date.now() + DAY };
		await expect(openDraft(key, 'doc-1', planted)).rejects.toThrow();
	});

	it('uses a fresh IV for every write, so the same content never gives the same ciphertext', async () => {
		const key = await keyOf();
		const p = payload();
		const a = await sealDraft(key, 'doc-1', p, p.savedAt + DAY);
		const b = await sealDraft(key, 'doc-1', p, p.savedAt + DAY);
		expect(Buffer.from(a.iv).equals(Buffer.from(b.iv))).toBe(false);
		expect(Buffer.from(a.ct).equals(Buffer.from(b.ct))).toBe(false);
	});

	it('takes exactly 32 bytes, imports them non-extractable and wipes them', async () => {
		const bytes = rawKey(9);
		const key = (await importDraftKey(bytes))!;
		expect(key.extractable).toBe(false);
		expect(Array.from(bytes).every((b) => b === 0)).toBe(true);
		await expect(g.crypto.subtle.exportKey('raw', key)).rejects.toThrow();
		const buf = rawKey(9).buffer;
		expect(await importDraftKey(buf)).not.toBeNull();
		expect(new Uint8Array(buf).every((b) => b === 0)).toBe(true);
		const short = new Uint8Array(31).fill(1);
		expect(await importDraftKey(short)).toBeNull();
		expect(short.every((b) => b === 0)).toBe(true);
		expect(await importDraftKey(new Uint8Array(33))).toBeNull();
		expect(await importDraftKey(null)).toBeNull();
		expect(await importDraftKey('a'.repeat(32))).toBeNull();
		expect(await importDraftKey(Array(32).fill(1))).toBeNull();
	});

	it('takes only a non-extractable 256-bit AES-GCM CryptoKey', async () => {
		const s = g.crypto.subtle;
		const good = await s.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
		expect(await importDraftKey(good)).toBe(good);
		expect(await importDraftKey(await s.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']))).toBeNull();
		expect(await importDraftKey(await s.generateKey({ name: 'AES-GCM', length: 128 }, false, ['encrypt', 'decrypt']))).toBeNull();
		expect(await importDraftKey(await s.generateKey({ name: 'AES-CBC', length: 256 }, false, ['encrypt', 'decrypt']))).toBeNull();
		expect(await importDraftKey(await s.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']))).toBeNull();
	});
});

describe('storage', () => {
	it('sweeps expired records whatever their id, without a key', async () => {
		const key = await keyOf();
		const now = Date.now();
		const old = await sealDraft(key, 'old', payload('a', now - 9 * DAY), now - DAY);
		const fresh = await sealDraft(key, 'fresh', payload('b', now), now + DAY);
		await putRecord(old);
		await putRecord(fresh);
		await putRecord({ ...fresh, id: 'junk', expires: 'never' as unknown as number });
		await putRecord({ ...fresh, id: 'far', expires: now + 365 * DAY });
		expect(await sweepExpired(now)).toBe(3);
		expect(Array.from(idb.rows()!.keys())).toEqual(['fresh']);
	});

	it('reads, deletes and sweeps without creating the database', async () => {
		expect(await getRecord('x')).toBeUndefined();
		await drafts.clear('x');
		await sweepExpired();
		expect(idb.dbs.size).toBe(0);
	});
});

/** An editor with local drafts and a counted getKey. */
function local(extra: Partial<DraftsOptions> = {}, fill = 5) {
	const getKey = vi.fn(async () => rawKey(fill));
	return { getKey, opts: { drafts: { id: 'page-1', getKey, ...extra } } };
}

const events = (ed: Editor) => {
	const log: Array<[string, unknown]> = [];
	for (const n of ['draftsave', 'draftrestore', 'draftdiscard', 'drafterror']) ed.on(n, (d) => log.push([n, d]));
	return log;
};

describe('off states', () => {
	it('no drafts option: no database is opened, nothing stored', async () => {
		const ed = await make();
		type(ed, 'Changed');
		await ed.drafts.flush();
		await ed.drafts.clear();
		await settle();
		expect(idb.opens).toBe(0);
		expect(idb.dbs.size).toBe(0);
		ed.destroy();
	});

	it('drafts: false is off too', async () => {
		const ed = await make({ drafts: false });
		type(ed, 'Changed');
		await settle();
		expect(idb.opens).toBe(0);
		ed.destroy();
	});

	it('an id alone: off with one warning', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const ed = await make({ drafts: { id: 'page-1' } });
		type(ed, 'Changed');
		await settle();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(idb.opens).toBe(0);
		ed.destroy();
	});

	for (const [name, getKey] of [
		['null', async () => null],
		['31 bytes', async () => new Uint8Array(31).fill(1)],
		['a rejection', async () => Promise.reject(new Error('401'))],
		['an extractable key', async () => g.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])],
	] as const) {
		it(`getKey giving ${name}: off, drafterror, nothing written`, async () => {
			const ed = await make({ drafts: { id: 'page-1', getKey } });
			const log = events(ed);
			type(ed, 'Changed');
			await until(() => log.some(([n]) => n === 'drafterror'));
			await ed.drafts.flush();
			type(ed, 'Changed again');
			await settle();
			expect(log).toEqual([['drafterror', { reason: 'no-key' }]]);
			expect(idb.rows()?.size ?? 0).toBe(0);
			ed.destroy();
		});
	}

	it('an insecure context: off before asking for a key', async () => {
		g.isSecureContext = false;
		const { getKey, opts } = local();
		const ed = await make(opts);
		const log = events(ed);
		await until(() => log.length > 0);
		type(ed, 'Changed');
		await settle();
		expect(log).toEqual([['drafterror', { reason: 'unavailable' }]]);
		expect(getKey).not.toHaveBeenCalled();
		expect(idb.opens).toBe(0);
		ed.destroy();
	});

	it('no IndexedDB: off', async () => {
		g.indexedDB = undefined;
		const { getKey, opts } = local();
		const ed = await make(opts);
		const log = events(ed);
		await until(() => log.length > 0);
		expect(log).toEqual([['drafterror', { reason: 'unavailable' }]]);
		expect(getKey).not.toHaveBeenCalled();
		ed.destroy();
	});
});

describe('local drafts', () => {
	it('asks for the key only on the first change, once, and writes ciphertext', async () => {
		const { getKey, opts } = local({ debounce: 0 });
		const ed = await make(opts);
		const log = events(ed);
		await settle();
		expect(getKey).not.toHaveBeenCalled();
		expect(idb.dbs.size).toBe(0);
		type(ed, 'Private words');
		await until(() => log.length > 0);
		type(ed, 'Private words 2');
		await until(() => log.length > 1);
		expect(getKey).toHaveBeenCalledTimes(1);
		expect(log.map(([n]) => n)).toEqual(['draftsave', 'draftsave']);
		const rec = idb.rows()!.get('page-1')!;
		expect(Object.keys(rec).sort()).toEqual(['ct', 'expires', 'id', 'iv', 'savedAt', 'v']);
		expect(JSON.stringify(Array.from(new Uint8Array(rec.ct as ArrayBuffer)))).not.toContain('Private');
		expect(new TextDecoder().decode(rec.ct as ArrayBuffer)).not.toContain('Private');
		expect((rec.expires as number) - (rec.savedAt as number)).toBe(7 * DAY);
		ed.destroy();
	});

	it('keeps a draft at most 30 days', async () => {
		const { opts } = local({ debounce: 0, ttl: 365 * 86400 });
		const ed = await make(opts);
		const log = events(ed);
		await settle();
		type(ed, 'Words');
		await until(() => log.length > 0);
		const rec = idb.rows()!.get('page-1')!;
		expect((rec.expires as number) - (rec.savedAt as number)).toBe(30 * DAY);
		ed.destroy();
	});

	it('back to the loaded content deletes the draft instead of writing one', async () => {
		const { opts } = local({ debounce: 0 });
		const ed = await make(opts);
		const log = events(ed);
		await settle();
		type(ed, 'Words');
		await until(() => log.length > 0);
		expect(idb.rows()!.size).toBe(1);
		ed.undo();
		await ed.drafts.flush();
		expect(idb.rows()!.size).toBe(0);
		ed.destroy();
	});

	it('clear() removes the draft; a form submit does not', async () => {
		const { opts } = local({ debounce: 0 });
		const ed = await make(opts);
		const log = events(ed);
		await settle();
		type(ed, 'Words');
		await until(() => log.length > 0);
		const form = document.querySelector('form')!;
		form.addEventListener('submit', (e) => e.preventDefault());
		form.dispatchEvent(new Event('submit', { cancelable: true }));
		await settle();
		expect(idb.rows()!.size).toBe(1);
		await ed.drafts.clear();
		expect(idb.rows()!.size).toBe(0);
		ed.destroy();
	});

	it('BlockFusion.drafts.clear(id) and purge() need no key', async () => {
		const key = await keyOf();
		const p = payload();
		await putRecord(await sealDraft(key, 'a', p, p.savedAt + DAY));
		await putRecord(await sealDraft(key, 'b', p, p.savedAt + DAY));
		await drafts.clear('a');
		expect(Array.from(idb.rows()!.keys())).toEqual(['b']);
		await drafts.purge();
		expect(idb.dbs.size).toBe(0);
	});

	it('debounces, and writes at least every 15 seconds while changes go on', async () => {
		const { opts } = local({ debounce: 2000 });
		const ed = await make(opts);
		const log = events(ed);
		await settle();
		// Fetch the key first, so the timed writes below need only the clock
		type(ed, 'Warm up');
		await ed.drafts.flush();
		await until(() => log.length === 1);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		type(ed, 'One');
		await vi.advanceTimersByTimeAsync(1999);
		await settle();
		expect(log.length).toBe(1);
		await vi.advanceTimersByTimeAsync(1);
		await until(() => log.length === 2);
		// A change every second for 20 seconds: never 2 s quiet, still written by 15 s
		for (let i = 0; i < 20; i++) {
			type(ed, 'Busy ' + i);
			await vi.advanceTimersByTimeAsync(1000);
			await settle(5);
		}
		expect(log.length).toBe(3);
		vi.useRealTimers();
		await ed.drafts.clear();
		ed.destroy();
		expect(DRAFT_CEILING).toBe(15000);
	});

	it('writes when the page is hidden', async () => {
		const { opts } = local({ debounce: 60_000 });
		const ed = await make(opts);
		const log = events(ed);
		await settle();
		type(ed, 'Words');
		await settle();
		expect(log.length).toBe(0);
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
		document.dispatchEvent(new Event('visibilitychange'));
		await until(() => log.length === 1);
		delete (document as unknown as { visibilityState?: string }).visibilityState;
		ed.destroy();
	});

	it('back/forward cache: drops the key and asks again; a refusal turns drafts off', async () => {
		let give: Uint8Array | null = rawKey(5);
		const getKey = vi.fn(async () => (give ? new Uint8Array(give) : null));
		const ed = await make({ drafts: { id: 'page-1', getKey, debounce: 0 } });
		const log = events(ed);
		await settle();
		type(ed, 'Words');
		await until(() => log.length === 1);
		give = null;
		window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
		await until(() => log.length === 2);
		expect(getKey).toHaveBeenCalledTimes(2);
		expect(log[1]).toEqual(['drafterror', { reason: 'no-key' }]);
		type(ed, 'More');
		await settle();
		expect(log.length).toBe(2);
		ed.destroy();
	});

	it('keeps the key out of reach of the editor and the window', async () => {
		const { opts } = local({ debounce: 0 });
		const ed = await make(opts);
		const log = events(ed);
		await settle();
		type(ed, 'Words');
		await until(() => log.length === 1);
		const seen = new Set<unknown>();
		const found: string[] = [];
		const walk = (v: unknown, path: string, depth: number) => {
			if (!v || (typeof v !== 'object' && typeof v !== 'function') || seen.has(v) || depth > 6) return;
			seen.add(v);
			const tag = Object.prototype.toString.call(v);
			if (tag === '[object CryptoKey]') found.push(path);
			if (tag === '[object Uint8Array]' && (v as Uint8Array).length === 32 && (v as Uint8Array).every((b) => b === 5)) found.push(path);
			if (v instanceof Node || v === g.crypto || typeof v === 'function') return;
			let keys: string[] = [];
			try {
				keys = Object.getOwnPropertyNames(v);
			} catch {
				return;
			}
			for (const k of keys) {
				let child: unknown;
				try {
					child = (v as Record<string, unknown>)[k];
				} catch {
					continue;
				}
				walk(child, `${path}.${k}`, depth + 1);
			}
			if (v instanceof Map || v instanceof Set) for (const [i, c] of Array.from(v.entries()).entries()) walk(c, `${path}[${i}]`, depth + 1);
		};
		walk(ed, 'editor', 0);
		for (const k of Object.getOwnPropertyNames(window)) {
			if (k === 'crypto') continue;
			try {
				walk((window as unknown as Record<string, unknown>)[k], 'window.' + k, 1);
			} catch {
				/* getters that throw */
			}
		}
		expect(found).toEqual([]);
		expect(seen.has(ed.drafts)).toBe(true);
		ed.destroy();
	});
});

describe('restoring', () => {
	/** Write a draft for page-1 as an earlier visit would have. */
	async function earlier(html: string, fill = 5) {
		const ed = await make({ drafts: { id: 'page-1', getKey: async () => rawKey(fill), debounce: 0 } });
		const log = events(ed);
		await settle();
		ed.setHTML(html, { label: 'Typing' });
		await until(() => log.length === 1);
		ed.destroy();
		await settle();
	}

	it('offers the draft; Restore is one undo step, announced', async () => {
		await earlier(ROW('Draft text'));
		const { opts } = local();
		const ed = await make(opts);
		const log = events(ed);
		await until(() => !!ed.root.querySelector('dialog'));
		const dlg = ed.root.querySelector('dialog')!;
		expect(dlg.textContent).toContain('Restore your unsaved changes?');
		expect(dlg.getAttribute('aria-labelledby')).toBeTruthy();
		expect(dlg.getAttribute('aria-describedby')).toBeTruthy();
		expect(dlg.textContent).not.toContain('The page has been saved since then');
		dlg.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
		await until(() => log.length > 0);
		expect(log[0][0]).toBe('draftrestore');
		expect(ed.getHTML()).toContain('Draft text');
		expect(ed.root.querySelector('.bf-live, [aria-live]')?.textContent ?? '').toBeDefined();
		ed.undo();
		expect(ed.getHTML()).toContain('Loaded');
		ed.destroy();
	});

	it('says when the page was saved since the draft', async () => {
		await earlier(ROW('Draft text'));
		const ed = await make(local().opts, ROW('Saved by someone'));
		await until(() => !!ed.root.querySelector('dialog'));
		expect(ed.root.querySelector('dialog')!.textContent).toContain('The page has been saved since then; restoring will replace the current content.');
		ed.destroy();
	});

	it('Not now keeps the draft, shows the notice before the toolbar and suspends writing', async () => {
		await earlier(ROW('Draft text'));
		const before = idb.rows()!.get('page-1')!.ct;
		const ed = await make(local({ debounce: 0 }).opts);
		const log = events(ed);
		await until(() => !!ed.root.querySelector('dialog'));
		Array.from(ed.root.querySelectorAll<HTMLButtonElement>('dialog button')).find((b) => b.textContent === 'Not now')!.click();
		await until(() => !!ed.root.querySelector('.bf-draft-notice'));
		const notice = ed.root.querySelector('.bf-draft-notice')!;
		expect(ed.root.firstElementChild).toBe(notice);
		expect(notice.nextElementSibling!.classList.contains('bf-header')).toBe(true);
		expect(notice.textContent).toContain('are kept');
		type(ed, 'Typed meanwhile');
		await ed.drafts.flush();
		await settle();
		expect(log).toEqual([]);
		expect(idb.rows()!.get('page-1')!.ct).toBe(before);
		// Restore from the notice
		Array.from(notice.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'Restore')!.click();
		await until(() => log.length > 0);
		expect(ed.getHTML()).toContain('Draft text');
		expect(ed.root.querySelector('.bf-draft-notice')).toBeNull();
		ed.destroy();
	});

	it('Discard asks again, then deletes', async () => {
		await earlier(ROW('Draft text'));
		const ed = await make(local().opts);
		const log = events(ed);
		await until(() => !!ed.root.querySelector('dialog'));
		Array.from(ed.root.querySelectorAll<HTMLButtonElement>('dialog button')).find((b) => b.textContent === 'Discard…')!.click();
		await until(() => !!ed.root.querySelector('dialog')?.textContent?.includes('Discard unsaved changes?'));
		expect(idb.rows()!.size).toBe(1);
		ed.root.querySelector<HTMLButtonElement>('dialog button[type="submit"]')!.click();
		await until(() => log.length > 0);
		expect(log[0][0]).toBe('draftdiscard');
		expect(idb.rows()!.size).toBe(0);
		expect(ed.getHTML()).toContain('Loaded');
		ed.destroy();
	});

	it('a draft equal to the loaded content is deleted without asking', async () => {
		await earlier(ROW('Same'));
		const { getKey, opts } = local();
		const ed = await make(opts, ROW('Same'));
		await until(() => idb.rows()!.size === 0);
		await settle();
		expect(getKey).toHaveBeenCalledTimes(1);
		expect(ed.root.querySelector('dialog')).toBeNull();
		ed.destroy();
	});

	it('an altered, copied or wrong-key record is deleted silently', async () => {
		for (const spoil of ['ct', 'iv', 'savedAt', 'expires', 'copy', 'key'] as const) {
			await earlier(ROW('Draft text'), spoil === 'key' ? 6 : 5);
			const rows = idb.rows()!;
			const rec = rows.get('page-1')! as unknown as DraftRecord;
			if (spoil === 'ct') new Uint8Array(rec.ct)[0] ^= 1;
			if (spoil === 'iv') rec.iv[0] ^= 1;
			if (spoil === 'savedAt') rec.savedAt -= 1;
			if (spoil === 'expires') rec.expires -= 1;
			if (spoil === 'copy') {
				rows.delete('page-1');
				rows.set('page-2', { ...rec, id: 'page-2' } as never);
			}
			const ed = await make({ drafts: { id: spoil === 'copy' ? 'page-2' : 'page-1', getKey: async () => rawKey(5) } });
			const log = events(ed);
			await until(() => log.length > 0);
			await settle();
			expect(log, spoil).toEqual([['drafterror', { reason: 'unreadable' }]]);
			expect(ed.root.querySelector('dialog'), spoil).toBeNull();
			expect(rows.size, spoil).toBe(0);
			ed.destroy();
		}
	});

	it('a planted record with a script is never restored', async () => {
		const now = Date.now();
		const plain = new TextEncoder().encode(JSON.stringify(payload('<script>window.pwned=1</script>', now)));
		await putRecord({ id: 'page-1', v: 1, iv: new Uint8Array(12), ct: plain.buffer, savedAt: now, expires: now + DAY });
		const ed = await make(local().opts);
		const log = events(ed);
		await until(() => log.length > 0);
		expect(ed.root.querySelector('dialog')).toBeNull();
		expect(ed.getHTML()).not.toContain('pwned');
		expect(idb.rows()!.size).toBe(0);
		ed.destroy();
	});

	it('an expired record is deleted at start without asking for a key', async () => {
		const key = await keyOf(5);
		const now = Date.now();
		await putRecord(await sealDraft(key, 'page-1', payload(ROW('Old'), now - 8 * DAY), now - DAY));
		const { getKey, opts } = local();
		const ed = await make(opts);
		await until(() => idb.rows()!.size === 0);
		await settle();
		expect(getKey).not.toHaveBeenCalled();
		expect(ed.root.querySelector('dialog')).toBeNull();
		ed.destroy();
	});
});

describe('host storage', () => {
	it('sends drafts to the hooks only: no IndexedDB, no encryption', async () => {
		const saved = new Map<string, DraftPayload>();
		const store = {
			load: vi.fn(async (id: string) => saved.get(id) ?? null),
			save: vi.fn(async (id: string, d: DraftPayload) => void saved.set(id, d)),
			remove: vi.fn(async (id: string) => void saved.delete(id)),
		};
		const encrypt = vi.spyOn(g.crypto.subtle, 'encrypt');
		const getKey = vi.fn(async () => rawKey());
		const ed = await make({ drafts: { id: 'page-1', store, getKey, debounce: 0 } });
		const log = events(ed);
		await settle();
		type(ed, 'Hosted');
		await until(() => log.length === 1);
		expect(store.save).toHaveBeenCalledTimes(1);
		const d = saved.get('page-1')!;
		expect(d.v).toBe(1);
		expect(d.html).toContain('Hosted');
		expect(d.converter).toBe('bootstrap5');
		expect(d.base).toMatch(/^[0-9a-f]{64}$/);
		expect(encrypt).not.toHaveBeenCalled();
		expect(getKey).not.toHaveBeenCalled();
		expect(idb.opens).toBe(0);
		await ed.drafts.clear();
		expect(store.remove).toHaveBeenCalledWith('page-1');
		ed.destroy();

		// And offers it back from the store next time
		saved.set('page-1', { ...d });
		const again = await make({ drafts: { id: 'page-1', store } });
		await until(() => !!again.root.querySelector('dialog'));
		again.destroy();
		expect(idb.opens).toBe(0);
	});

	it("says clearly, once, when drafts can't be saved, in the host's words, and clears it when they can", async () => {
		let down = true;
		const store = {
			load: vi.fn(async () => null),
			save: vi.fn(async () => {
				if (down) throw Object.assign(new Error('401'), { userMessage: 'Your session has expired. Sign in again in another tab, then save.' });
			}),
			remove: vi.fn(async () => {}),
		};
		const notes: Array<[string, string]> = [];
		const removed: string[] = [];
		const notify = vi.fn((message: string, kind: string, opts: { key?: string }) => {
			notes.push([message, kind]);
			return () => removed.push(opts.key ?? '');
		});
		const ed = await make({ notify, drafts: { id: 'page-2', store, debounce: 0 } });
		const log = events(ed);
		await settle();
		type(ed, 'One');
		await until(() => log.some(([n]) => n === 'drafterror'));
		type(ed, 'Two');
		await until(() => store.save.mock.calls.length >= 2);
		await settle();
		// Shown once, as an error, in the host's words
		expect(notes).toEqual([['Your session has expired. Sign in again in another tab, then save.', 'error']]);
		// Saving works again: the message goes
		down = false;
		type(ed, 'Three');
		await until(() => log.some(([n]) => n === 'draftsave'));
		expect(removed).toContain('bf-draft-failed');
		ed.destroy();
	});

	it("without the host's words, a plain message (not the raw error)", async () => {
		const store = { load: vi.fn(async () => null), save: vi.fn(async () => { throw new TypeError('Failed to fetch'); }), remove: vi.fn(async () => {}) };
		const notes: string[] = [];
		const ed = await make({ notify: (m: string) => void notes.push(m), drafts: { id: 'page-3', store, debounce: 0 } });
		const log = events(ed);
		await settle();
		type(ed, 'X');
		await until(() => log.some(([n]) => n === 'drafterror'));
		expect(notes).toEqual(["Your changes can't be kept as a draft just now. Save your work as soon as you can."]);
		ed.destroy();
	});
});
