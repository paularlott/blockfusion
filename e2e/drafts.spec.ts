/**
 * Draft recovery in real browsers: IndexedDB and WebCrypto as they are
 * (127.0.0.1 is a secure context). The key comes from a stand-in for the
 * host's authenticated endpoint (POST, no-store), never from the page.
 */
import { expect, test, type Page } from '@playwright/test';
import { ROW, axe, compact, setup } from './helpers';

const ID = 'e2e-doc-1';
const LOADED = ROW('<p>Loaded text</p>');

/** Look at and change the drafts database from the page, as someone at the browser could. */
function dbTools() {
	const open = () =>
		new Promise<IDBDatabase | null>((resolve) => {
			const r = indexedDB.open('blockfusion-drafts');
			r.onupgradeneeded = () => r.transaction!.abort(); // not there: don't make it
			r.onsuccess = () => resolve(r.result);
			r.onerror = (e) => {
				e.preventDefault();
				resolve(null);
			};
		});
	const run = async <T,>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
		const db = await open();
		if (!db) return undefined;
		return new Promise((resolve, reject) => {
			const tx = db.transaction('drafts', mode);
			const req = fn(tx.objectStore('drafts'));
			tx.oncomplete = () => {
				db.close();
				resolve(req ? req.result : undefined);
			};
			tx.onerror = () => reject(tx.error);
		});
	};
	(window as any).draftDb = {
		get: (id: string) => run('readonly', (s) => s.get(id)),
		all: () => run('readonly', (s) => s.getAll()),
		put: async (rec: unknown) => {
			let db = await open();
			if (!db) {
				// Make it as the editor would, for planted records
				db = await new Promise<IDBDatabase>((resolve) => {
					const r = indexedDB.open('blockfusion-drafts', 1);
					r.onupgradeneeded = () => r.result.createObjectStore('drafts', { keyPath: 'id' });
					r.onsuccess = () => resolve(r.result);
				});
			}
			db.close();
			return run('readwrite', (s) => s.put(rec));
		},
	};
}

/** A summary of the stored record, without decrypting anything. */
const stored = (page: Page) =>
	page.evaluate(async (id) => {
		const r = await (window as any).draftDb.get(id);
		if (!r) return null;
		const ct = new Uint8Array(r.ct);
		return {
			keys: Object.keys(r).sort(),
			iv: Array.from(r.iv as Uint8Array).join(','),
			ivLength: (r.iv as Uint8Array).byteLength,
			ct: Array.from(ct).join(','),
			ctText: Array.from(ct, (b) => String.fromCharCode(b)).join(''),
			savedAt: r.savedAt as number,
			expires: r.expires as number,
		};
	}, ID);

let keyRequests = 0;

test.beforeEach(async ({ page }) => {
	keyRequests = 0;
	// The host's key endpoint: POST, authenticated (here: always), no-store
	await page.route('**/e2e/draft-key', (route) => {
		keyRequests++;
		if (route.request().method() !== 'POST') return route.fulfill({ status: 405 });
		return route.fulfill({ status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }, body: Buffer.alloc(32, 0x5a) });
	});
	await page.addInitScript(dbTools);
});

/** Open the harness with drafts on; events go to window.draftEvents. */
async function open(page: Page, html = LOADED, extra: Record<string, unknown> = {}) {
	await page.goto('e2e/harness.html');
	await page.evaluate(
		async ([h, x, id]) => {
			const w = window as any;
			w.draftEvents = [];
			const getKey = async () => {
				const r = await fetch('draft-key', { method: 'POST', cache: 'no-store', credentials: 'same-origin' });
				return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
			};
			await w.make({ ...x, drafts: { id, getKey, debounce: 200 } }, h);
			for (const n of ['draftsave', 'draftrestore', 'draftdiscard', 'drafterror']) w.ed.on(n, () => w.draftEvents.push(n));
		},
		[html, extra, ID] as const,
	);
	await expect(page.locator('.bf-editor')).toBeVisible();
	return page.frameLocator('iframe.bf-canvas');
}

const events = (page: Page) => page.evaluate(() => (window as any).draftEvents as string[]);

/** Type at the end of the first paragraph and wait for the draft. */
async function typeAndSave(page: Page, text: string) {
	const canvas = page.frameLocator('iframe.bf-canvas');
	await canvas.locator('[data-bf-content] p').first().click();
	await page.keyboard.press('End');
	await page.keyboard.type(text);
	await expect.poll(() => compact(page)).toContain(text.trim());
	// Write what is there now (a reload within the debounce would lose the last words)
	await page.evaluate(() => (window as any).ed.drafts.flush());
	await expect.poll(() => events(page)).toContain('draftsave');
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Restore your unsaved changes?' });

test('only ciphertext is stored, in IndexedDB, and every write has a new IV', async ({ page }) => {
	await open(page);
	await typeAndSave(page, ' private words');
	const rec = (await stored(page))!;
	expect(rec.keys).toEqual(['ct', 'expires', 'id', 'iv', 'savedAt', 'v']);
	expect(rec.ivLength).toBe(12);
	expect(rec.ctText).not.toContain('private');
	expect(rec.ctText).not.toContain('Loaded');
	expect(rec.expires - rec.savedAt).toBe(7 * 86400 * 1000);
	expect(keyRequests).toBe(1);
	const elsewhere = await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length, cookie: document.cookie }));
	expect(elsewhere).toEqual({ local: 0, session: 0, cookie: '' });
	// The same content written twice: different IV and ciphertext
	await page.evaluate(() => (window as any).ed.drafts.flush());
	const a = (await stored(page))!;
	await page.evaluate(() => (window as any).ed.drafts.flush());
	const b = (await stored(page))!;
	expect(a.iv).not.toBe(b.iv);
	expect(a.ct).not.toBe(b.ct);
	expect(keyRequests).toBe(1);
	// The key isn't on the editor or the window
	const leaks = await page.evaluate(() => {
		const found: string[] = [];
		const seen = new Set<unknown>();
		const walk = (v: unknown, path: string, depth: number) => {
			if (!v || typeof v !== 'object' || seen.has(v) || depth > 5 || v instanceof Node) return;
			seen.add(v);
			if (v instanceof CryptoKey) found.push(path);
			for (const k of Object.keys(v)) {
				try {
					walk((v as any)[k], path + '.' + k, depth + 1);
				} catch {
					/* a getter that throws */
				}
			}
		};
		walk((window as any).ed, 'ed', 0);
		for (const k of Object.keys(window)) walk((window as any)[k], 'window.' + k, 1);
		return found;
	});
	expect(leaks).toEqual([]);
});

test('restore: offered after a reload, one undo step, announced', async ({ page, browserName }) => {
	await open(page);
	await typeAndSave(page, ' and more');
	await page.reload();
	await open(page);
	await expect(dialog(page)).toBeVisible();
	await expect(dialog(page)).toContainText('were not saved');
	// Focus starts on Restore and stays in the dialog
	await expect(page.getByRole('button', { name: 'Restore' })).toBeFocused();
	// Safari moves to buttons with Option+Tab
	const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
	for (let i = 0; i < 6; i++) {
		await page.keyboard.press(tab);
		expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true);
	}
	await page.getByRole('button', { name: 'Restore' }).focus();
	await page.keyboard.press('Enter');
	await expect(dialog(page)).toBeHidden();
	await expect.poll(() => compact(page)).toContain('Loaded text and more');
	await expect(page.locator('.bf-editor [aria-live]').first()).toContainText('Unsaved changes restored. Undo to go back.');
	await expect.poll(() => events(page)).toContain('draftrestore');
	// Focus went to the canvas: undo goes straight back to the loaded content
	await page.keyboard.press('ControlOrMeta+z');
	await expect.poll(() => compact(page)).not.toContain('and more');
	await expect.poll(() => compact(page)).toContain('Loaded text');
});

test('Not now (Escape) keeps the draft in a notice and stops writing', async ({ page }) => {
	await open(page);
	await typeAndSave(page, ' kept for later');
	const first = (await stored(page))!;
	await page.reload();
	const canvas = await open(page);
	await expect(dialog(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(dialog(page)).toBeHidden();
	const notice = page.getByRole('region', { name: 'Unsaved changes' });
	await expect(notice).toBeVisible();
	await expect(notice).toContainText('are kept');
	// The notice comes before the toolbar in tab order, and has focus now (nothing else had it)
	await expect(notice.getByRole('button', { name: 'Restore' })).toBeFocused();
	expect(await page.evaluate(() => {
		const n = document.querySelector('.bf-draft-notice')!;
		const t = document.querySelector('.bf-toolbar')!;
		return !!(n.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING);
	})).toBe(true);
	// Typing now doesn't replace the kept draft
	await canvas.locator('[data-bf-content] p').first().click();
	await page.keyboard.press('End');
	await page.keyboard.type(' typed later');
	await page.waitForTimeout(800);
	expect((await stored(page))!.ct).toBe(first.ct);
	expect(await events(page)).not.toContain('draftsave');
	// Still there: no timer
	await page.waitForTimeout(1500);
	await expect(notice).toBeVisible();
	await notice.getByRole('button', { name: 'Restore' }).click();
	await expect(notice).toBeHidden();
	await expect.poll(() => compact(page)).toContain('kept for later');
});

test('Discard asks once more, then deletes the draft', async ({ page }) => {
	await open(page);
	await typeAndSave(page, ' to be thrown away');
	await page.reload();
	await open(page);
	await expect(dialog(page)).toBeVisible();
	await page.getByRole('button', { name: 'Discard…' }).click();
	const confirm = page.getByRole('alertdialog', { name: 'Discard unsaved changes?' });
	await expect(confirm).toBeVisible();
	expect(await stored(page)).not.toBeNull();
	await confirm.getByRole('button', { name: 'Discard', exact: true }).click();
	await expect(confirm).toBeHidden();
	await expect.poll(() => events(page)).toContain('draftdiscard');
	await expect.poll(() => stored(page)).toBeNull();
	expect(await compact(page)).not.toContain('thrown away');
});

for (const field of ['ct', 'iv', 'savedAt', 'expires', 'copy'] as const) {
	test(`a record with a changed ${field} is deleted without a prompt`, async ({ page }) => {
		await open(page);
		await typeAndSave(page, ' secret');
		await page.evaluate(
			async ([id, f]) => {
				const db = (window as any).draftDb;
				const r = await db.get(id);
				if (f === 'ct') {
					const b = new Uint8Array(r.ct);
					b[5] ^= 1;
				}
				if (f === 'iv') r.iv[0] ^= 1;
				if (f === 'savedAt') r.savedAt -= 1000;
				if (f === 'expires') r.expires += 1000;
				if (f === 'copy') r.id = 'e2e-doc-2';
				await db.put(r);
			},
			[ID, field] as const,
		);
		await page.reload();
		if (field === 'copy') {
			// The copy is opened under its new id
			await page.goto('e2e/harness.html');
			await page.evaluate(async () => {
				const w = window as any;
				w.draftEvents = [];
				const getKey = async () => new Uint8Array(await (await fetch('draft-key', { method: 'POST' })).arrayBuffer());
				await w.make({ drafts: { id: 'e2e-doc-2', getKey } }, '');
				w.ed.on('drafterror', () => w.draftEvents.push('drafterror'));
			});
		} else {
			await open(page);
		}
		await expect.poll(() => events(page)).toContain('drafterror');
		await expect(page.locator('dialog')).toHaveCount(0);
		const left = await page.evaluate((id) => (window as any).draftDb.get(id), field === 'copy' ? 'e2e-doc-2' : ID);
		expect(left).toBeUndefined();
	});
}

test('a planted record with a script is never restored', async ({ page }) => {
	await page.goto('e2e/harness.html');
	await page.evaluate(async (id) => {
		const now = Date.now();
		const html = '<div class="row"><div class="col-md-12"><p>Planted</p><script>window.pwned = 1<\/script></div></div>';
		const plain = new TextEncoder().encode(JSON.stringify({ v: 1, html, converter: 'bootstrap5', savedAt: now, base: '' }));
		await (window as any).draftDb.put({ id, v: 1, iv: new Uint8Array(12), ct: plain.buffer, savedAt: now, expires: now + 86400000 });
	}, ID);
	await open(page);
	await expect.poll(() => events(page)).toContain('drafterror');
	await expect(page.locator('dialog')).toHaveCount(0);
	expect(await page.evaluate(() => (window as any).pwned)).toBeUndefined();
	expect(await compact(page)).not.toContain('Planted');
	expect(await stored(page)).toBeNull();
});

test('an expired record is deleted at start without asking for the key', async ({ page }) => {
	await page.goto('e2e/harness.html');
	await page.evaluate(async (id) => {
		const now = Date.now();
		await (window as any).draftDb.put({ id, v: 1, iv: new Uint8Array(12), ct: new Uint8Array(40).buffer, savedAt: now - 9 * 86400000, expires: now - 86400000 });
		await (window as any).draftDb.put({ id: 'someone-else', v: 1, iv: new Uint8Array(12), ct: new Uint8Array(40).buffer, savedAt: now - 9 * 86400000, expires: now - 1 });
	}, ID);
	await open(page);
	await expect.poll(() => page.evaluate(() => (window as any).draftDb.all().then((a: unknown[]) => a.length))).toBe(0);
	await page.waitForTimeout(300);
	expect(keyRequests).toBe(0);
	await expect(page.locator('dialog')).toHaveCount(0);
});

test('without the drafts option no database is created', async ({ page }) => {
	const canvas = await setup(page, {}, LOADED);
	await canvas.locator('[data-bf-content] p').first().click();
	await page.keyboard.press('End');
	await page.keyboard.type(' typed');
	await page.waitForTimeout(2500);
	const names = await page.evaluate(async () => (typeof indexedDB.databases === 'function' ? (await indexedDB.databases()).map((d) => d.name) : null));
	test.skip(names === null, 'indexedDB.databases() is not available here');
	expect(names).not.toContain('blockfusion-drafts');
	expect(keyRequests).toBe(0);
});

for (const theme of ['light', 'dark'] as const) {
	test(`axe, ${theme}: the restore dialog and the notice`, async ({ page }) => {
		await open(page, LOADED, { theme });
		await typeAndSave(page, ' more');
		await page.reload();
		await open(page, LOADED, { theme });
		await expect(dialog(page)).toBeVisible();
		expect(await axe(page, 'dialog[open]')).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(page.locator('.bf-draft-notice')).toBeVisible();
		expect(await axe(page, '.bf-editor')).toEqual([]);
		// Discard from the notice asks first
		await page.locator('.bf-draft-notice').getByRole('button', { name: 'Discard…' }).click();
		await expect(page.getByRole('alertdialog')).toBeVisible();
		expect(await axe(page, 'dialog[open]')).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(page.locator('.bf-draft-notice')).toBeVisible();
	});
}

test('a real reload (the form keeps no copy) offers the draft', async ({ page }) => {
	// The host page as served: autocomplete="off" on the form, content in the markup
	await page.goto('e2e/harness-drafts.html');
	const canvas = page.frameLocator('iframe.bf-canvas');
	await canvas.locator('[data-bf-content] p').first().click();
	await page.keyboard.press('End');
	await page.keyboard.type(' after a reload');
	await expect.poll(() => compact(page)).toContain('after a reload');
	await page.evaluate(() => (window as any).ed.drafts.flush());
	await expect.poll(() => page.evaluate(() => (window as any).draftEvents)).toContain('draftsave');
	await page.reload();
	// The browser didn't put the unsaved text back into the form...
	await expect(page.locator('#content')).not.toHaveValue(/after a reload/);
	// ...so the draft is offered, not taken for the saved copy and deleted
	await expect(dialog(page)).toBeVisible();
	await page.getByRole('button', { name: 'Restore', exact: true }).click();
	await expect.poll(() => compact(page)).toContain('after a reload');
});

/*
 * A store that answers slowly: the author has opened Insert › Table… before
 * the draft arrives. The prompt waits until that dialog is closed (a restore
 * under it would replace the page it inserts into), and the insert works.
 * (WebKit also logged a ResizeObserver loop here.)
 */
for (const choice of ['Restore', 'Not now', 'Discard'] as const) {
	test(`the prompt waits for an open dialog, then ${choice}`, async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(String(e)));
		await page.goto('e2e/harness.html');
		await page.evaluate(
			([draft, loaded]) => {
				const w = window as any;
				w.make(
					{
						drafts: {
							id: 'slow-1',
							store: {
								load: () => new Promise((r) => setTimeout(() => r({ v: 1, html: draft, converter: 'bootstrap5', savedAt: Date.now() - 1000, base: 'zz' }), 800)),
								save() {},
								remove() {},
							},
						},
					},
					loaded,
				);
			},
			[ROW('<p>Draft text</p>'), LOADED] as const,
		);
		const canvas = page.frameLocator('iframe.bf-canvas');
		await canvas.locator('[data-bf-content] p').first().click();
		await expect.poll(() => page.evaluate(() => !!(window as any).ed.canvas.selectionCol)).toBe(true);
		await page.evaluate(() => (window as any).ed.exec('table'));
		const table = page.getByRole('dialog', { name: 'Insert table' });
		await table.getByLabel('Columns').focus();
		// The draft has arrived by now, but its prompt doesn't come up over the dialog
		await page.waitForTimeout(1500);
		await expect(dialog(page)).toBeHidden();
		await expect(table.getByLabel('Columns')).toBeFocused();
		await table.getByRole('button', { name: 'Insert table' }).click();
		await expect.poll(() => compact(page)).toContain('<table class="table">');
		// Then it asks
		await expect(dialog(page)).toBeVisible();
		if (choice === 'Discard') {
			await dialog(page).getByRole('button', { name: 'Discard…' }).click();
			await page.getByRole('alertdialog').getByRole('button', { name: 'Discard', exact: true }).click();
		} else await dialog(page).getByRole('button', { name: choice, exact: true }).click();
		await expect(page.locator('dialog[open]')).toHaveCount(0);
		if (choice === 'Restore') {
			await expect.poll(() => compact(page)).toContain('Draft text');
			// Into the text, ready to type
			await expect.poll(() => page.evaluate(() => (window as any).ed.canvas.doc.activeElement?.hasAttribute('data-bf-content'))).toBe(true);
		} else {
			const html = await compact(page);
			expect(html).toContain('Loaded text');
			expect(html).toContain('<table class="table">');
		}
		expect(errors).toEqual([]);
	});
}

test('a draft cleared while its prompt waits for a dialog is never offered', async ({ page }) => {
	await page.goto('e2e/harness.html');
	await page.evaluate(
		([draft, loaded]) =>
			(window as any).make(
				{ drafts: { id: 'slow-2', store: { load: () => new Promise((r) => setTimeout(() => r({ v: 1, html: draft, converter: 'bootstrap5', savedAt: Date.now() - 1000, base: 'zz' }), 300)), save() {}, remove() {} } } },
				loaded,
			),
		[ROW('<p>Draft text</p>'), LOADED] as const,
	);
	const canvas = page.frameLocator('iframe.bf-canvas');
	await canvas.locator('[data-bf-content] p').first().click();
	await expect.poll(() => page.evaluate(() => !!(window as any).ed.canvas.selectionCol)).toBe(true);
	await page.evaluate(() => (window as any).ed.exec('table'));
	await page.waitForTimeout(800);
	await page.evaluate(() => (window as any).ed.drafts.clear());
	await page.keyboard.press('Escape');
	await page.waitForTimeout(300);
	await expect(page.locator('dialog[open]')).toHaveCount(0);
	expect(await compact(page)).toContain('Loaded text');
});

test('no ResizeObserver loop while the canvas grows to fit (WebKit reported one)', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(String(e)));
	page.on('console', (m) => m.text().includes('ResizeObserver') && errors.push(m.text()));
	await page.route(/youtube-nocookie\.com/, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Player</title>' }));
	const embed = '<div class="ratio ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Vid"></iframe></div>';
	for (const end of [embed, '<hr>', embed, '<hr>']) {
		const canvas = await setup(page, {}, ROW(`<p>Intro</p>${end}`));
		await canvas.locator('[data-bf-content] p').first().click();
		await page.keyboard.press('End');
		await page.keyboard.type('X');
		await page.keyboard.press('ControlOrMeta+z');
		await page.waitForTimeout(300);
	}
	expect(errors).toEqual([]);
});
