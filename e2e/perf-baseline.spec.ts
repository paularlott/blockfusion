/**
 * Cost per key on long pages, against the recorded baseline
 * (e2e/perf-baseline.json: P0's, re-recorded by P7 for P8 to compare with).
 *
 *   BF_PERF=record  npx playwright test e2e/perf-baseline.spec.ts --workers=1
 *   BF_PERF=compare npx playwright test e2e/perf-baseline.spec.ts --workers=1
 *
 * Off unless BF_PERF is set: timings need a quiet machine and one worker,
 * not a busy parallel run. `record` replaces this browser's numbers in the
 * baseline file; `compare` fails a scenario that got slower than the
 * baseline by more than BF_PERF_TOLERANCE (default 1.25, plus BF_PERF_NOISE ms, default 5, for
 * noise). P7's target: per-key time at 1000 rows within 20% of 10 rows, and
 * no worse than this baseline at 200.
 *
 * Each scenario places the caret, warms up, then times typing letters,
 * Enter and Backspace separately, the median of three rounds (ms a key: wall time over the keys
 * including one frame, as Playwright sends them; the same overhead in every
 * run).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { TWO_COLS } from './helpers';

const MODE = process.env.BF_PERF;
const TOLERANCE = Number(process.env.BF_PERF_TOLERANCE ?? 1.25);
// Timings come in steps of about 1.7 ms (the display's frames): a 5 ms key can measure 10 from one run to the next
const NOISE = Number(process.env.BF_PERF_NOISE ?? 5);
const FILE = resolve('e2e/perf-baseline.json');

interface Numbers {
	type: number;
	enter: number;
	backspace: number;
}
interface Baseline {
	note: string;
	results: Record<string, Record<string, Numbers>>;
}

const rows = (n: number) => Array.from({ length: n }, (_, i) => TWO_COLS(`<h2>Section ${i}</h2><p>Paragraph ${i} with <strong>some</strong> text.</p>`, `<p>Second column ${i}</p>`)).join('');
const paras = (n: number) => `<div class="row"><div class="col-md-12">${Array.from({ length: n }, (_, i) => `<p>Para ${i} <span style="color: rgb(200, 0, ${i % 255});">coloured ${i}</span> and <strong>bold</strong> text.</p>`).join('')}</div></div>`;

const SCENARIOS: Array<{ id: string; html: () => string; caret: string }> = [
	{ id: 'rows-10', html: () => rows(10), caret: 'Paragraph 5 with' },
	{ id: 'rows-200', html: () => rows(200), caret: 'Paragraph 100 with' },
	{ id: 'rows-1000', html: () => rows(1000), caret: 'Paragraph 500 with' },
	// The R2 slow-Enter page: 1,500 paragraphs in one column
	{ id: 'paras-1500', html: () => paras(1500), caret: 'Para 750 ' },
];

async function timeKeys(page: Page, key: string, n: number): Promise<number> {
	const t = Date.now();
	for (let i = 0; i < n; i++) await page.keyboard.press(key);
	await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
	return (Date.now() - t) / n;
}

function read(): Baseline {
	return existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { note: '', results: {} };
}

// A trace snapshots the whole page on every key Playwright sends, a cost that grows with the
// page and is not the editor's (P0's baseline included it: about 70 ms a key at 1000 rows)
test.use({ trace: 'off' });

test.describe('per-key cost against the baseline', () => {
	test.skip(!MODE, 'Timings: run with BF_PERF=record or BF_PERF=compare, one worker');
	test.describe.configure({ timeout: 180_000 });

	for (const s of SCENARIOS) {
		test(s.id, async ({ page }, info) => {
			test.skip(info.project.name === 'phone', 'Desktop browsers');
			await page.goto('e2e/harness.html');
			await page.evaluate((h) => (window as any).make({}, h), s.html());
			await page.evaluate((text) => {
				const d = (window as any).ed.canvas.doc as Document;
				const w = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
				for (let n = w.nextNode(); n; n = w.nextNode()) {
					const i = n.textContent!.indexOf(text);
					if (i < 0) continue;
					const content = n.parentElement!.closest('[data-bf-content]') as HTMLElement;
					content.focus({ preventScroll: true });
					(n.parentElement as HTMLElement).scrollIntoView({ block: 'center' });
					d.getSelection()!.collapse(n, i + text.length);
					return;
				}
				throw new Error(`no text ${text}`);
			}, s.caret);
			await page.waitForTimeout(200);
			await timeKeys(page, 'a', 5);
			// The median of three rounds, each typing, then Enter, then Backspace (which takes the new lines off again)
			const rounds: Numbers[] = [];
			for (let i = 0; i < 3; i++) rounds.push({ type: await timeKeys(page, 'a', 20), enter: await timeKeys(page, 'Enter', 10), backspace: await timeKeys(page, 'Backspace', 10) });
			const median = (k: keyof Numbers) => rounds.map((r) => r[k]).sort((a, b) => a - b)[1];
			const got: Numbers = { type: median('type'), enter: median('enter'), backspace: median('backspace') };
			for (const k of Object.keys(got) as Array<keyof Numbers>) got[k] = Math.round(got[k] * 10) / 10;
			console.log(`${info.project.name} ${s.id}: typing ${got.type} ms, Enter ${got.enter} ms, Backspace ${got.backspace} ms a key`);
			if (MODE === 'record') {
				const b = read();
				b.note = `ms a key (wall time, Playwright keyboard, one frame included, no trace), recorded ${process.env.BF_PERF_LABEL ?? 'after P7'}. Compare on the same machine.`;
				(b.results[info.project.name] ??= {})[s.id] = got;
				writeFileSync(FILE, JSON.stringify(b, null, '\t') + '\n');
				return;
			}
			const was = read().results[info.project.name]?.[s.id];
			test.skip(!was, `No baseline for ${info.project.name} ${s.id}`);
			for (const k of Object.keys(got) as Array<keyof Numbers>) {
				expect.soft(got[k], `${k}: ${got[k]} ms a key, baseline ${was![k]} ms`).toBeLessThanOrEqual(was![k] * TOLERANCE + NOISE);
			}
		});
	}
});
