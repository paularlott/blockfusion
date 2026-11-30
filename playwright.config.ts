/**
 * Browser tests (e2e/): the built editor (dist/) in real browsers, for what
 * jsdom can't do: layout, selection, typing, the clipboard, pointer drags,
 * focus, and axe on the rendered page.
 *
 *   npm run test:e2e                         every browser
 *   npm run test:e2e -- --project=firefox    one
 *
 * Chrome and Edge are the ones installed on the machine (channel). Firefox
 * and WebKit are Playwright's own builds (`npx playwright install firefox
 * webkit`): Playwright can't drive an installed Firefox or Safari, and its
 * WebKit is the engine Safari uses. Build first (`npm run build`).
 */
import { defineConfig, devices } from '@playwright/test';

// BF_E2E_PORT lets several checkouts run their tests at once
const PORT = Number(process.env.BF_E2E_PORT ?? 5199);

export default defineConfig({
	testDir: 'e2e',
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e-report' }]],
	outputDir: 'e2e-results',
	use: {
		baseURL: `http://127.0.0.1:${PORT}/`,
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		viewport: { width: 1280, height: 900 },
	},
	webServer: {
		command: `python3 -m http.server ${PORT} --bind 127.0.0.1`,
		url: `http://127.0.0.1:${PORT}/e2e/harness.html`,
		reuseExistingServer: !process.env.CI,
		stdout: 'ignore',
		stderr: 'ignore',
	},
	projects: [
		{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 1280, height: 900 } } },
		{ name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge', viewport: { width: 1280, height: 900 } } },
		{ name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 900 } } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 900 } } },
		// A phone: touch, a narrow toolbar (the More menu)
		{ name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' } },
	],
});
