/**
 * A small in-memory IndexedDB for the drafts tests (jsdom has none): open
 * with upgrades (and an aborted upgrade that leaves no database), one
 * keyPath store, get/put/delete/getAll, transactions that complete after
 * their requests, deleteDatabase and databases(). Values are structured
 * clones, as in a browser. Events run as microtasks, so fake timers don't
 * stop them.
 */
type Rec = Record<string, unknown>;
interface Db {
	version: number;
	stores: Map<string, { keyPath: string; rows: Map<IDBValidKey, unknown> }>;
	conns: Set<Conn>;
}

const later = (fn: () => void) => queueMicrotask(fn);

class Req<T = unknown> {
	result: T | undefined = undefined;
	error: DOMException | null = null;
	transaction: { abort(): void } | null = null;
	onsuccess: ((e: Rec) => void) | null = null;
	onerror: ((e: Rec) => void) | null = null;
	onupgradeneeded: ((e: Rec) => void) | null = null;
	onblocked: ((e: Rec) => void) | null = null;
}

class Tx {
	oncomplete: (() => void) | null = null;
	onerror: (() => void) | null = null;
	onabort: (() => void) | null = null;
	error: DOMException | null = null;
	private pending = 0;
	private finished = false;
	constructor(private db: Db, private name: string) {
		this.check();
	}
	private check() {
		// Completes once no request is outstanding (after their callbacks had a chance to add more)
		later(() =>
			later(() => {
				if (this.pending || this.finished) return;
				this.finished = true;
				this.oncomplete?.();
			}),
		);
	}
	private run<T>(op: () => T): Req<T> {
		if (this.finished) throw new DOMException('Transaction finished', 'TransactionInactiveError');
		const req = new Req<T>();
		this.pending++;
		later(() => {
			req.result = op();
			req.onsuccess?.({ target: req });
			this.pending--;
			this.check();
		});
		return req;
	}
	objectStore(name: string) {
		const s = this.db.stores.get(name ?? this.name);
		if (!s) throw new DOMException('No store', 'NotFoundError');
		return {
			get: (key: IDBValidKey) => this.run(() => (s.rows.has(key) ? structuredClone(s.rows.get(key)) : undefined)),
			getAll: () => this.run(() => Array.from(s.rows.values(), (v) => structuredClone(v))),
			put: (value: Rec) => this.run(() => {
				const key = value[s.keyPath] as IDBValidKey;
				s.rows.set(key, structuredClone(value));
				return key;
			}),
			delete: (key: IDBValidKey) => this.run(() => void s.rows.delete(key)),
		};
	}
}

class Conn {
	onversionchange: (() => void) | null = null;
	onclose: (() => void) | null = null;
	closed = false;
	constructor(public db: Db, public name: string) {}
	get objectStoreNames() {
		return { contains: (n: string) => this.db.stores.has(n) };
	}
	createObjectStore(name: string, opts: { keyPath: string }) {
		this.db.stores.set(name, { keyPath: opts.keyPath, rows: new Map() });
	}
	transaction(name: string, _mode?: string) {
		if (this.closed) throw new DOMException('Closed', 'InvalidStateError');
		return new Tx(this.db, name);
	}
	close() {
		this.closed = true;
		this.db.conns.delete(this);
	}
}

export class FakeIndexedDB {
	dbs = new Map<string, Db>();
	opens = 0;

	open(name: string, version = 1) {
		this.opens++;
		const req = new Req<Conn>();
		later(() => {
			let db = this.dbs.get(name);
			const isNew = !db;
			if (!db) {
				db = { version: 0, stores: new Map(), conns: new Set() };
				this.dbs.set(name, db);
			}
			const conn = new Conn(db, name);
			req.result = conn;
			if (version > db.version) {
				let aborted = false;
				req.transaction = { abort: () => (aborted = true) };
				const old = db.version;
				req.onupgradeneeded?.({ oldVersion: old, newVersion: version, target: req });
				req.transaction = null;
				if (aborted) {
					if (isNew) this.dbs.delete(name);
					req.result = undefined;
					req.error = new DOMException('Upgrade aborted', 'AbortError');
					req.onerror?.({ target: req, preventDefault() {} });
					return;
				}
				db.version = version;
			}
			db.conns.add(conn);
			req.onsuccess?.({ target: req });
		});
		return req;
	}

	deleteDatabase(name: string) {
		const req = new Req<undefined>();
		later(() => {
			const db = this.dbs.get(name);
			for (const c of Array.from(db?.conns ?? [])) c.onversionchange?.();
			this.dbs.delete(name);
			req.onsuccess?.({ target: req });
		});
		return req;
	}

	async databases() {
		return Array.from(this.dbs.entries(), ([name, db]) => ({ name, version: db.version }));
	}

	/** The rows of a store, for tests to look at and change (not clones). */
	rows(name = 'blockfusion-drafts', store = 'drafts'): Map<IDBValidKey, Rec> | null {
		return (this.dbs.get(name)?.stores.get(store)?.rows as Map<IDBValidKey, Rec>) ?? null;
	}
}
