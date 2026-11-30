/**
 * Matrix tier T1: the golden rows (tables/golden.ts), one Playwright test
 * each, in every browser. One page a worker, reused: each row makes a new
 * editor on it (no page load), so the tier stays quick as it grows.
 *
 *   npx playwright test e2e/matrix/t1.spec.ts                 all browsers
 *   npx playwright test e2e/matrix/t1.spec.ts -g R5-          one bug's rows
 *
 * A row fails with the list of oracles it broke (run.ts). Rows marked
 * `fail` are expected failures (open bugs).
 */
import { test as base, expect, type Page } from '@playwright/test';
import type { Violation } from '../../test/edit/invariants';
import { injectTestHelpers, watchErrors } from '../editing';
import { compareColumns, expectations, runCell, runWithSentinel, type Oracle } from './run';
import { GOLDEN, type Engine } from './tables/golden';
import { operationById } from './tables/operations';

const test = base.extend<{}, { matrixPage: { page: Page; errors: { list: string[] } } }>({
	matrixPage: [
		async ({ browser }, use, workerInfo) => {
			const u = workerInfo.project.use as Record<string, any>;
			const context = await browser.newContext({
				baseURL: u.baseURL,
				viewport: u.viewport,
				userAgent: u.userAgent,
				deviceScaleFactor: u.deviceScaleFactor,
				isMobile: u.isMobile,
				hasTouch: u.hasTouch,
			});
			const page = await context.newPage();
			const errors = watchErrors(page);
			await page.goto('e2e/harness.html');
			await injectTestHelpers(page);
			await use({ page, errors });
			await context.close();
		},
		{ scope: 'worker' },
	],
});

// No traces: the one page a worker reuses makes a trace that grows with every row, and
// WebKit slows down with it until rows time out (a row's failure message says what broke)
test.use({ trace: 'off' });

const applies = (b: { browsers?: Engine[] } | undefined, engine: string) => !!b && (!b.browsers || b.browsers.includes(engine as Engine));

for (const row of GOLDEN) {
	test(`${row.id} ${row.html ? 'custom fixture' : `${row.context}/${row.selection}`} × ${row.op}: ${row.bug}`, async ({ matrixPage, browserName, isMobile }) => {
		const { page, errors } = matrixPage;
		const op = operationById(row.op);
		// WebKit under a full parallel run takes longer than the default for a row and its undo/redo checks
		test.slow(browserName === 'webkit');
		test.skip(!!op.desktopOnly && isMobile, 'Toolbar clicks: the phone toolbar folds these into its More menu');
		const why = op.skip?.[browserName as Engine];
		test.skip(!!why, why);
		test.fail(applies(row.fail, browserName), row.fail?.id);

		const want = Array.isArray(row.expect) ? row.expect : [row.expect];
		const skip = Object.keys(row.skipOracles ?? {}) as Oracle[];
		const violations: Violation[] = [];

		const ex = await expectations(page, want);
		// 1 and 5: with the sentinel typed at the caret
		if (want.some((w) => w.includes('|')) && !skip.includes('caret')) {
			const got = await runWithSentinel(page, row);
			violations.push(...(await compareColumns(page, 'caret', got, ex.sentinel)));
		}
		// The rest, on a fresh run of the same row
		const run = await runCell(page, row, {
			expectFinal: ex.saved,
			pressed: row.pressed,
			clipboard: row.clipboard,
			skip,
			errors,
		});
		violations.push(...run.violations);

		// Oracles expected to fail (known bugs): they must still fail, and are left out
		const expectedFail = Object.entries(row.failOracles ?? {}).filter(([, b]) => applies(b, browserName));
		for (const [oracle, b] of expectedFail) {
			const has = violations.some((v) => v.oracle === oracle);
			expect.soft(has, `oracle ${oracle} was expected to fail (${b!.id}) but passes: take the failOracles entry off`).toBe(true);
		}
		const left = violations.filter((v) => !expectedFail.some(([o]) => o === v.oracle));
		expect(left.map((v) => `[${v.oracle}] ${v.message}`)).toEqual([]);
	});
}
