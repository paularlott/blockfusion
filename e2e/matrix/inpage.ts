/**
 * The test-side editing helpers, bundled into the test page as
 * `window.bfTest` (see injectTestHelpers in e2e/editing.ts): the selection
 * marker parser and printer and the invariant checker from test/edit, the
 * same code the vitest tables use.
 */
import * as invariants from '../../test/edit/invariants';
import * as markers from '../../test/edit/markers';
import { readSel, resolveSel, type Pos } from '../../src/edit/position';
import { savedSel } from '../../src/edit/transaction';

const show = (p: Pos) => `${p.gap ? 'gap ' : ''}[${p.block.join(',')}]:${p.offset}${p.side === 1 ? '+' : ''}`;

/**
 * The selection in a column as undo keeps it (oracle 6): resolved, as saved
 * positions (src/edit/transaction.ts savedSel), printed "anchor → focus".
 * null when the selection is not in this column.
 */
function selState(root: Element): string | null {
	const s = readSel(root.ownerDocument);
	if (!s || s.col !== root.getAttribute('data-bf-content')) return null;
	const saved = savedSel(root, resolveSel(root, s));
	// Where undo would put it: resolved again in the column as saved (no empty typing
	// lines; an empty column shows as one empty paragraph)
	const copy = root.cloneNode(true) as Element;
	for (const el of Array.from(copy.children)) if (el.hasAttribute('data-bf-typing') && !(el.textContent ?? '').trim() && !el.querySelector('img,iframe,video,table,hr')) el.remove();
	if (!copy.children.length && !(copy.textContent ?? '').trim()) copy.innerHTML = '<p><br></p>';
	const r = resolveSel(copy, saved);
	return `${show(r.anchor)} → ${show(r.focus)}`;
}

(window as unknown as { bfTest: unknown }).bfTest = { ...markers, ...invariants, selState };
