# Draft recovery

With the `drafts` option the editor keeps the author's unsaved changes as a draft while they work. If the tab is closed, the browser crashes or a save fails (an expired session, a validation error), the next time the same document opens the editor asks:

> **Restore your unsaved changes?** Changes from 12 Mar 2026, 14:05 were not saved.
> [Restore] [Discard…] [Not now]

The question waits while another of the editor's dialogs is open (Insert › Table…, a link, the HTML source, ...), and comes up once it is closed: those dialogs work on the page as it is, and restoring under them would replace it.

- **Restore** puts the draft in the editor as one undo step ("Restore unsaved changes"): Undo goes back to the content the page loaded with.
- **Discard…** asks once more, then deletes the draft.
- **Not now** (or Escape) keeps the draft. A notice above the toolbar says so, with Restore and Discard… buttons, and stays until the author chooses. Until then no new draft is written, so the kept one isn't overwritten; the notice says that too.

If the page has been saved since the draft was written, the question adds "The page has been saved since then; restoring will replace the current content." A draft that matches the content the page loaded with is deleted without asking.

Drafts are off unless the host turns them on, and the host must do some of the work. This page is the contract.

## The guarantee, and its conditions

**On a shared computer (the same operating system account and browser profile, with the developer tools available), the next person cannot read another author's draft.**

That holds only when all of these are true:

1. **The key comes from your authenticated backend.** `getKey` fetches it from an endpoint that answers only the signed-in author it belongs to. The key is never in the page's HTML, a script, a data attribute, a cookie or anything else the browser keeps.
2. **The endpoint is `POST` and answers with `Cache-Control: no-store`**, so the key is never in the HTTP cache, the back/forward cache or the history.
3. **The key is rotated (or destroyed) at logout and when the password changes**, not when the session expires. Derive it from a per-user secret, not from the session: an expired session can't fetch the key anyway, and the author who signs in again must get the same key back, or the draft written before the expiry can't be read. After a logout the drafts left in the browser are ciphertext nobody can decrypt; the editor deletes them the next time it finds one.
4. **The pages with the editor are not cached** (`Cache-Control: no-store` on them too), and the login page calls `BlockFusion.drafts.purge()`.
5. **The site is served over HTTPS** (WebCrypto needs a secure context; on plain http drafts are off).
6. **The browser doesn't keep the form's own copy.** The editor keeps its `<textarea>` up to date for form posts, and browsers put form values back after a reload (Firefox) or Back (Safari). Put `autocomplete="off"` **on the `<form>`, in the page's markup**. On the textarea alone it doesn't stop Safari, and set from a script it stops neither Firefox nor Safari. It is needed for recovery too: without it the editor is handed the unsaved text as if it were saved, takes the draft for a saved copy and deletes it. The editor warns in the console when the form lacks it.

While the author is signed in, anyone using their browser session can, of course, see what they see: the guarantee is about the next person, after logout.

What the editor does to keep its side:

- Local drafts are AES-256-GCM ciphertext in IndexedDB (database `blockfusion-drafts`, store `drafts`), one record per id: `{ id, v: 1, iv, ct, savedAt, expires }`. No title, user name, URL or content hash is stored in clear.
- The key is imported as a non-extractable `CryptoKey`, and the bytes `getKey` returned are overwritten with zeros. The key is kept in memory only, inside the drafts plugin: never in IndexedDB, localStorage, sessionStorage, cookies, the DOM or `history.state`, never logged, never on `window` or the editor object.
- Every write has a fresh random 96-bit IV. The record's id and timestamps are authenticated with it, so a record copied to another id, or with a changed expiry, fails to decrypt.
- Any record that fails to decrypt (the wrong key after a rotation, a changed byte, a planted record) is deleted without a prompt or a visible error. The host gets a `drafterror` event with no content. Don't show an `unreadable` error to the user: it would tell the next person a draft existed.
- The key is fetched once per page load: at start only if there is a draft for this id, otherwise on the first change. So drafting carries on when the session expires or the network drops.
- When the page comes back from the back/forward cache, the key is dropped and `getKey` is called again. If that is refused, drafts are off and `drafterror` fires, so the host can reload or clear the page.

What the editor never does, whatever the options:

- store a draft in plain text, in localStorage or sessionStorage, or with a key the browser made or keeps;
- fall back to any of those when the key is missing: no key means no drafts;
- delete a draft when the form is submitted (a submit can fail, which is exactly when the draft is needed).

## Turning it on

```js
const editor = BlockFusion.create('#content', {
  drafts: {
    id: draftId,                         // from the server, see below
    getKey: async () => {
      const res = await fetch('/admin/drafts/key', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'X-CSRF-Token': csrfToken },
        body: new URLSearchParams({ id: draftId }),
      });
      return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
    },
  },
});

// After the server confirms the save:
await editor.drafts.clear();
```

On the login page (and on the page after logout):

```js
BlockFusion.drafts.purge();
```

### `id`

An opaque, stable string for **this author, this document and this field**, made by the server: for example a hex HMAC of the user id, the record id and the field name under a server secret. It must not contain names, email addresses or anything else that identifies a person or a page, since it is stored in clear. The same id must come back the next time the same author opens the same field, or the draft won't be found.

### `getKey`

Called at most once per page load (and once more after a back/forward restore). Return one of:

- exactly **32 random bytes** (`ArrayBuffer` or `Uint8Array`); the editor wipes them once imported;
- a **non-extractable 256-bit AES-GCM `CryptoKey`** with `encrypt` and `decrypt` usages;
- `null` (or reject) when there is no key: not signed in, the endpoint failed.

Anything else (31 bytes, an extractable key, another algorithm) turns drafts off for this page load and fires `drafterror`. Nothing is written.

The endpoint must:

- answer only an authenticated author, for an id that is theirs (check a CSRF token as for any POST);
- be `POST`, with `Cache-Control: no-store` (the body format is yours: raw bytes, or JSON with the key in base64, as long as `getKey` turns it into the 32 bytes);
- give the same key for the same author until logout or a password change, and a new one after: derive it from a per-user secret kept server-side (e.g. HMAC-SHA-256 of the id with a key made from a server secret and the user's token secret) that is replaced at logout and when the password changes. Don't tie it to the session id: a session that expires and is signed into again must get the same key, or the draft can't be recovered.
- not cache the bytes and return the same buffer twice: the editor zeroes the buffer it is given, so a second use would be all zeros (drafts would turn off).

### `store`: keeping drafts on your server instead

```js
drafts: {
  id: draftId,
  store: {
    load: (id) => fetch(`/admin/drafts/${id}`).then((r) => (r.ok ? r.json() : null)),
    save: async (id, draft) => {
      const r = await fetch(`/admin/drafts/${id}`, { method: 'PUT', body: JSON.stringify(draft) });
      // Say why in your own words: the editor shows userMessage to the author
      if (r.status === 401) throw Object.assign(new Error('401'), { userMessage: 'Your session has expired. Sign in again in another tab, then save.' });
      if (!r.ok) throw new Error(String(r.status));
    },
    remove: (id) => fetch(`/admin/drafts/${id}`, { method: 'DELETE' }).then(() => {}),
  },
}
```

When `save` (or `load` or `remove`) fails, the editor tells the author once, as an error through
its notifications (or the `notify` option): "Your changes can't be kept as a draft just now. Save
your work as soon as you can." Reject with an error that has a `userMessage` to put it in your own
words, such as an expired session. The message goes as soon as a draft is saved again, and
`drafterror` fires with `reason: 'storage'` each time.

With `store`, the editor does no encryption and writes nothing to the browser: the draft (`{ v: 1, html, converter, savedAt, base }`) goes only to your hooks, and `getKey` is not used. Your server is then responsible for who may read a draft and for deleting old ones. A draft older than `ttl` that `load` returns is removed and not offered.

### Other settings

| Setting | Default | |
| --- | --- | --- |
| `ttl` | `604800` (7 days) | Seconds a draft is kept. At most 30 days. Expired drafts are deleted every time an editor with drafts starts, whatever their id, without a key. |
| `debounce` | `2000` | Milliseconds after the last change before a draft is written. While changes continue, one is written at least every 15 seconds. A draft is also written when the page is hidden (best effort: the browser may not wait for it). |

## API

```js
editor.drafts.clear();      // delete this editor's draft: call it after the server confirms a save
editor.drafts.flush();      // write the draft now
BlockFusion.drafts.clear(id); // delete one local draft (no key needed)
BlockFusion.drafts.purge();   // delete every local draft on this browser for this site (no key needed)

editor.on('draftsave', ({ savedAt }) => {});
editor.on('draftrestore', ({ savedAt }) => {});
editor.on('draftdiscard', () => {});
editor.on('drafterror', ({ reason }) => {});  // 'unavailable', 'no-key', 'unreadable' or 'storage'; never content
```

`editor.drafts` exists whether or not drafts are on (its methods then do nothing), so the host can always call `clear()` after a save. Neither `BlockFusion.drafts.clear` nor `purge` creates the database when there is none, so they are safe on a login page.

## When drafts are off

- no `drafts` option, or `drafts: false`: nothing is stored anywhere and no IndexedDB database is opened;
- `drafts` with an `id` but neither `getKey` nor `store`: off, with one console warning;
- no WebCrypto (plain http) or no IndexedDB, or `getKey` gives no acceptable key: off for this page load, with a `drafterror` event.

## Limitations

- **Two tabs on the same document:** the last one to write wins.
- **The last moments can be lost.** Drafts are written after a pause, at least every 15 seconds, and when the page is hidden; encryption is asynchronous, so a write started as the tab closes may not finish.
- **Memory.** JavaScript can't promise that no other copy of the key's bytes is left in memory (for example in the fetch response); the editor wipes the copy it was given and keeps only a non-extractable key, which is gone when the page is.
- **During the session**, a script on the page or someone at the author's open browser can use the key the page holds (as they could use the session itself). Rotating the key at logout is what protects the next person.
