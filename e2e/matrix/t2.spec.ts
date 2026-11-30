/**
 * Matrix tier T2: the generated cross product of operations × contexts ×
 * the selections each context lists, with oracles 2-4 and 6-10 (no golden
 * HTML). One test a context, every cell of it run on one editor (setHTML
 * and a cleared history between cells), so the tier needs no page loads.
 *
 * Off unless asked for, and meant for Chrome on every commit and every
 * browser nightly (plan 4.2):
 *
 *   BF_MATRIX=t2 npx playwright test e2e/matrix/t2.spec.ts --project=chrome
 *   BF_MATRIX=t2 BF_MATRIX_UPDATE=1 npx playwright test e2e/matrix/t2.spec.ts --project=chrome
 *
 * Cells that break an oracle today are listed in a baseline,
 * e2e/matrix/t2-baseline/<project>/<context>.json ({ "selection × op":
 * ["oracle", ...] }). A test fails on a broken oracle that isn't in the
 * baseline (a regression); one in the baseline that now holds is reported
 * as an annotation, so the baseline can be tightened with BF_MATRIX_UPDATE=1.
 * The baselines only shrink as the editing core lands; P8 ends with them
 * empty. A browser without a baseline file records nothing as known.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';
import type { Violation } from '../../test/edit/invariants';
import { injectTestHelpers, watchErrors } from '../editing';
import { runCell, type Oracle } from './run';
import { CONTEXTS } from './tables/contexts';
import { OPERATIONS } from './tables/operations';
import { selectionById } from './tables/selections';
import type { Engine } from './tables/golden';

const ON = (process.env.BF_MATRIX ?? '').split(',').includes('t2');
const UPDATE = !!process.env.BF_MATRIX_UPDATE;
/** Only these operations (comma-separated ids), for a quicker look. */
const ONLY_OPS = process.env.BF_MATRIX_OPS?.split(',');

const test = base.extend<{}, { matrixPage: { page: Page; errors: { list: string[] } } }>({
	matrixPage: [
		async ({ browser }, use, workerInfo) => {
			const u = workerInfo.project.use as Record<string, any>;
			const context = await browser.newContext({ baseURL: u.baseURL, viewport: u.viewport, userAgent: u.userAgent, deviceScaleFactor: u.deviceScaleFactor, isMobile: u.isMobile, hasTouch: u.hasTouch });
			const page = await context.newPage();
			const errors = watchErrors(page);
			await page.goto('e2e/harness.html');
			await injectTestHelpers(page);
			await page.evaluate(() => (window as any).make({}, ''));
			await use({ page, errors });
			await context.close();
		},
		{ scope: 'worker' },
	],
});

const baselineFile = (project: string, ctx: string) => resolve(`e2e/matrix/t2-baseline/${project}/${ctx}.json`);

test.describe('T2', () => {
	test.skip(!ON, 'T2 runs with BF_MATRIX=t2');
	test.describe.configure({ timeout: 30 * 60_000 });

	for (const ctx of CONTEXTS) {
		test(`T2 ${ctx.id}`, async ({ matrixPage, browserName, isMobile }, info) => {
			const { page, errors } = matrixPage;
			const sels = Object.keys(ctx.cols ?? ctx.sel);
			const found: Record<string, Oracle[]> = {};
			const detail: Record<string, Violation[]> = {};
			for (const s of sels) {
				const collapsed = selectionById(s).collapsed;
				for (const op of OPERATIONS) {
					if (ONLY_OPS && !ONLY_OPS.includes(op.id)) continue;
					if ((op.on === 'caret' && !collapsed) || (op.on === 'range' && collapsed)) continue;
					if (op.desktopOnly && isMobile) continue;
					if (op.skip?.[browserName as Engine]) continue;
					const key = `${s} × ${op.id}`;
					let v: Violation[];
					try {
						v = (await runCell(page, { context: ctx.id, selection: s, op: op.id }, { reuse: true, errors })).violations;
					} catch (e) {
						v = [{ oracle: 'errors', message: `the cell threw: ${String(e).split('\n')[0]}` }];
						// A cell that threw may have left a dialog or a broken editor: start again
						await page.keyboard.press('Escape').catch(() => {});
						await page.evaluate(() => (window as any).make({}, '')).catch(() => {});
					}
					if (v.length) {
						found[key] = [...new Set(v.map((x) => x.oracle as Oracle))].sort();
						detail[key] = v;
					}
				}
			}
			const file = baselineFile(info.project.name, ctx.id);
			if (UPDATE) {
				mkdirSync(dirname(file), { recursive: true });
				writeFileSync(file, JSON.stringify(found, null, '\t') + '\n');
				return;
			}
			const known: Record<string, string[]> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
			const regressions: string[] = [];
			const fixed: string[] = [];
			for (const [key, oracles] of Object.entries(found)) {
				for (const o of oracles) if (!known[key]?.includes(o)) regressions.push(`${key} [${o}] ${detail[key].filter((x) => x.oracle === o).map((x) => x.message).join(' | ').slice(0, 400)}`);
			}
			for (const [key, oracles] of Object.entries(known)) for (const o of oracles) if (!found[key]?.includes(o as Oracle)) fixed.push(`${key} [${o}]`);
			if (fixed.length) info.annotations.push({ type: 'fixed', description: `Now passing (tighten the baseline with BF_MATRIX_UPDATE=1): ${fixed.join(', ')}` });
			expect(regressions, `new failures in ${ctx.id} (not in ${file})`).toEqual([]);
		});
	}
});
