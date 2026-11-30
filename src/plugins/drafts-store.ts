/**
 * Draft storage for local mode (docs/drafts.md): AES-256-GCM records in
 * IndexedDB, with a key the host holds. Only ciphertext, the opaque id and
 * two timestamps are stored. Nothing here keeps a key: callers pass one in,
 * and keep it in their own closure.
 *
 * Never add a fallback that stores drafts without the host's key
 * (plaintext, sessionStorage, a key made or kept in the browser): the next
 * person on a shared computer could read them.
 */
import type { DraftPayload } from '../types';

export const DB_NAME = 'blockfusion-drafts';
export const STORE = 'drafts';
/** The longest a draft may be kept, in seconds (30 days). */
export const MAX_TTL = 30 * 24 * 60 * 60;

/** A stored draft: ciphertext and what is needed to check it, nothing readable. */
export interface DraftRecord {
	id: string;
	v: 1;
	iv: Uint8Array;
	ct: ArrayBuffer;
	savedAt: number;
	expires: number;
}

const tag = (x: unknown) => Object.prototype.toString.call(x);
const subtle = (): SubtleCrypto | null => globalThis.crypto?.subtle ?? null;
const factory = (): IDBFactory | null => {
	try {
		return globalThis.indexedDB ?? null;
	} catch {
		return null;
	}
};

/** Local drafts can work here: a secure context with WebCrypto and IndexedDB. */
export function localAvailable(): boolean {
	return globalThis.isSecureContext === true && !!subtle() && typeof globalThis.crypto?.getRandomValues === 'function' && !!factory();
}

/* ------------------------------------------------------------ encryption */

/**
 * Turn what the host's getKey gave into a key, or null when it isn't one we
 * accept: exactly 32 bytes, or a non-extractable 256-bit AES-GCM CryptoKey
 * that can encrypt and decrypt. Bytes are imported as non-extractable and
 * then overwritten with zeros (the caller's buffer: the editor takes it over).
 */
export async function importDraftKey(material: unknown): Promise<CryptoKey | null> {
	const s = subtle();
	if (!s || material === null || typeof material !== 'object') return null;
	if (tag(material) === '[object CryptoKey]') {
		const k = material as CryptoKey;
		const alg = k.algorithm as AesKeyAlgorithm;
		const ok = alg?.name === 'AES-GCM' && alg.length === 256 && k.extractable === false && k.usages.includes('encrypt') && k.usages.includes('decrypt');
		return ok ? k : null;
	}
	let bytes: Uint8Array | null = null;
	if (tag(material) === '[object ArrayBuffer]') bytes = new Uint8Array(material as ArrayBuffer);
	else if (tag(material) === '[object Uint8Array]') bytes = material as Uint8Array;
	if (!bytes) return null;
	try {
		if (bytes.byteLength !== 32) return null;
		return await s.importKey('raw', bytes as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
	} catch {
		return null;
	} finally {
		bytes.fill(0);
	}
}

const encoder = new TextEncoder();

/** Additional authenticated data: binds a record to its id and timestamps. */
export function draftAad(id: string, savedAt: number, expires: number): Uint8Array {
	return encoder.encode(JSON.stringify(['blockfusion-draft', 1, id, savedAt, expires]));
}

/** Encrypt a draft for `id` under a fresh random 96-bit IV. */
export async function sealDraft(key: CryptoKey, id: string, payload: DraftPayload, expires: number): Promise<DraftRecord> {
	const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
	const ct = await subtle()!.encrypt(
		{ name: 'AES-GCM', iv: iv as BufferSource, additionalData: draftAad(id, payload.savedAt, expires) as BufferSource, tagLength: 128 },
		key,
		encoder.encode(JSON.stringify(payload)) as BufferSource,
	);
	return { id, v: 1, iv, ct, savedAt: payload.savedAt, expires };
}

/** A well-formed payload (from a decrypted record or the host's store), or null. */
export function checkPayload(p: unknown): DraftPayload | null {
	if (!p || typeof p !== 'object') return null;
	const d = p as Record<string, unknown>;
	if (d.v !== 1 || typeof d.html !== 'string' || typeof d.converter !== 'string' || typeof d.base !== 'string') return null;
	if (typeof d.savedAt !== 'number' || !Number.isFinite(d.savedAt)) return null;
	return { v: 1, html: d.html, converter: d.converter, savedAt: d.savedAt, base: d.base };
}

/**
 * Decrypt a record stored under `id`. Throws on anything wrong: the wrong
 * id, a bad shape, an altered byte or timestamp, the wrong key, or a
 * payload that doesn't match its record.
 */
export async function openDraft(key: CryptoKey, id: string, rec: unknown): Promise<DraftPayload> {
	const r = rec as Partial<DraftRecord> | null;
	if (!r || typeof r !== 'object' || r.id !== id || r.v !== 1) throw new Error('bad record');
	if (tag(r.iv) !== '[object Uint8Array]' || r.iv!.byteLength !== 12 || tag(r.ct) !== '[object ArrayBuffer]') throw new Error('bad record');
	if (typeof r.savedAt !== 'number' || typeof r.expires !== 'number' || !Number.isFinite(r.savedAt) || !Number.isFinite(r.expires)) throw new Error('bad record');
	if (r.expires - r.savedAt > MAX_TTL * 1000 || r.expires < Date.now()) throw new Error('bad record');
	const plain = await subtle()!.decrypt(
		{ name: 'AES-GCM', iv: r.iv as BufferSource, additionalData: draftAad(id, r.savedAt, r.expires) as BufferSource, tagLength: 128 },
		key,
		r.ct!,
	);
	const payload = checkPayload(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain)));
	if (!payload || payload.savedAt !== r.savedAt) throw new Error('bad payload');
	return payload;
}

/** Hex SHA-256 of a string (FNV-1a when WebCrypto is missing, in store mode on plain http). */
export async function hashHex(text: string): Promise<string> {
	const s = subtle();
	if (s) {
		const d = new Uint8Array(await s.digest('SHA-256', encoder.encode(text) as BufferSource));
		return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
	}
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
	return 'fnv' + h.toString(16).padStart(8, '0');
}

/* ------------------------------------------------------------ IndexedDB */

let connection: Promise<IDBDatabase> | null = null;

const done = <T>(req: IDBRequest<T>) =>
	new Promise<T>((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});

/**
 * Open the database. Without `create`, a database that doesn't exist yet
 * stays that way (null): reading, deleting and sweeping never create one.
 */
async function openDb(create: boolean): Promise<IDBDatabase | null> {
	if (connection) return connection;
	const f = factory();
	if (!f) return null;
	if (!create && typeof f.databases === 'function') {
		try {
			if (!(await f.databases()).some((d) => d.name === DB_NAME)) return null;
		} catch {
			/* fall through: the upgrade below is aborted instead */
		}
		if (connection) return connection;
	}
	const opening = new Promise<IDBDatabase | null>((resolve, reject) => {
		const req = f.open(DB_NAME, 1);
		let aborted = false;
		req.onupgradeneeded = (e) => {
			if (e.oldVersion === 0 && !create) {
				aborted = true;
				req.transaction?.abort();
				return;
			}
			const db = req.result;
			if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
		};
		req.onsuccess = () => {
			const db = req.result;
			// Let purge() (deleteDatabase) and other tabs' upgrades through
			db.onversionchange = () => {
				db.close();
				connection = null;
			};
			db.onclose = () => (connection = null);
			resolve(db);
		};
		req.onerror = (e) => {
			e.preventDefault?.();
			if (aborted) resolve(null);
			else reject(req.error);
		};
	});
	const shared = opening.then((db) => {
		if (!db) throw new Error('none');
		return db;
	});
	connection = shared;
	try {
		return await shared;
	} catch (err) {
		if (connection === shared) connection = null;
		if ((err as Error)?.message === 'none') return null;
		throw err;
	}
}

/** Run `fn` in a transaction on the drafts store; resolves when it completes. */
async function withStore<T>(create: boolean, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<T> | T): Promise<T | undefined> {
	const db = await openDb(create);
	if (!db) return undefined;
	const tx = db.transaction(STORE, mode);
	const finished = new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error ?? new Error('aborted'));
	});
	const result = await fn(tx.objectStore(STORE));
	await finished;
	return result;
}

/** The record stored for `id`, if any (never creates the database). */
export async function getRecord(id: string): Promise<unknown> {
	return withStore(false, 'readonly', (s) => done(s.get(id)));
}

/** Store a sealed record (creates the database the first time). */
export async function putRecord(rec: DraftRecord): Promise<void> {
	await withStore(true, 'readwrite', (s) => {
		s.put(rec);
	});
}

/** Delete one record (never creates the database). */
export async function deleteRecord(id: string): Promise<void> {
	await withStore(false, 'readwrite', (s) => {
		s.delete(id);
	});
}

/**
 * Delete every record past its expiry, or with no valid expiry, whatever
 * its id. Needs no key, and never creates the database.
 */
export async function sweepExpired(now = Date.now()): Promise<number> {
	let n = 0;
	await withStore(false, 'readwrite', (s) => {
		// Delete inside the success callback, while the transaction is surely active
		const req = s.getAll();
		req.onsuccess = () => {
			for (const r of req.result as Array<Partial<DraftRecord>>) {
				const bad = typeof r.expires !== 'number' || !Number.isFinite(r.expires) || r.expires < now || r.expires > now + MAX_TTL * 1000 + 60_000;
				if (bad && r.id !== undefined) {
					s.delete(r.id as IDBValidKey);
					n++;
				}
			}
		};
	});
	return n;
}

/** Delete the whole database: every draft on this browser for this site. Needs no key. */
export async function purgeAll(): Promise<void> {
	const f = factory();
	if (!f) return;
	const open = connection;
	connection = null;
	try {
		(await open)?.close();
	} catch {
		/* it never opened */
	}
	await new Promise<void>((resolve, reject) => {
		const req = f.deleteDatabase(DB_NAME);
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
}
