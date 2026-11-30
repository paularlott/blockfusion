/**
 * The regression specs' test object: each test fails on a page error or a
 * console error (oracle 9), on top of its own assertions.
 *
 * One test per historical bug (CORE-PLAN.md 4.4), named by its id (R1-1,
 * R5-3, ...). Expected HTML is exact (the column as saved, see
 * e2e/editing.ts) and the same in every browser. A bug still open is marked
 * `test.fail()` with its id: it flips to an unexpected pass, and the
 * marker comes off, when the editing core fixes it.
 */
import { expect, test as base } from '@playwright/test';
import { watchErrors } from '../editing';

export const test = base.extend<{ errors: { list: string[] } }>({
	errors: [
		async ({ page }, use) => {
			const errors = watchErrors(page);
			await use(errors);
			expect.soft(errors.list, 'page and console errors').toEqual([]);
		},
		{ auto: true },
	],
});

export { expect };

export const YT = '<div class="ratio ratio-16x9"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Vid" style="border: 0"></iframe></div>';
/** The same embed as the model stores it (neutral classes). */
export const YT_SAVED = '<div class="bf-embed bf-embed-16x9"><iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="Vid" style="border: 0"></iframe></div>';
export const T = (cell: string) => `<table class="table"><tbody><tr><td>${cell}</td></tr></tbody></table>`;
