/**
 * Build the distributable files:
 *   dist/blockfusion.js       IIFE, global BlockFusion
 *   dist/blockfusion.mjs      ES module
 *   dist/blockfusion.css      editor chrome styles
 *   dist/blockfusion-grid.css stylesheet for sites using the CSS grid converter
 *   dist/blockfusion-assistant.js / .mjs  the optional AI assistant (global BlockFusionAssistant)
 * Pass --watch to rebuild on change.
 */
import * as esbuild from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const watch = process.argv.includes('--watch');
const notice = '/*! BlockFusion | Copyright (c) 2026 Paul Arlott | MIT License */';
const banner = { js: notice, css: notice };
const target = ['es2020', 'chrome100', 'firefox100', 'safari15'];

/**
 * CSS kept in a TypeScript string (the canvas styles, the assistant's) is
 * minified as CSS: esbuild leaves strings alone, comments and all.
 */
const cssStrings = {
	name: 'css-strings',
	setup(build) {
		build.onLoad({ filter: /(canvas-css|assistant[\\/]styles)\.ts$/ }, async (args) => {
			let src = await readFile(args.path, 'utf8');
			const parts = [...src.matchAll(/= `([^`$]*)`;/g)];
			for (const m of parts.reverse()) {
				const css = (await esbuild.transform(m[1], { loader: 'css', minify: true, target })).code.trim();
				src = src.slice(0, m.index) + '= ' + JSON.stringify(css) + ';' + src.slice(m.index + m[0].length);
			}
			return { contents: src, loader: 'ts' };
		});
	},
};

const common = { bundle: true, minify: true, target, banner, logLevel: 'info', plugins: [cssStrings] };

const configs = [
	{ ...common, entryPoints: ['src/index.ts'], format: 'iife', globalName: 'BlockFusion', outfile: 'dist/blockfusion.js' },
	{ ...common, entryPoints: ['src/index.ts'], format: 'esm', outfile: 'dist/blockfusion.mjs' },
	{ ...common, entryPoints: ['src/styles/blockfusion.css'], outfile: 'dist/blockfusion.css' },
	// The assistant on its own, so pages without AI don't download it
	{ ...common, entryPoints: ['src/assistant/index.ts'], format: 'iife', globalName: 'BlockFusionAssistant', outfile: 'dist/blockfusion-assistant.js' },
	{ ...common, entryPoints: ['src/assistant/index.ts'], format: 'esm', outfile: 'dist/blockfusion-assistant.mjs' },
];

async function gridCss() {
	const mod = await import(pathToFileURL(resolve('dist/blockfusion.mjs')).href + '?t=' + Date.now());
	await writeFile('dist/blockfusion-grid.css', banner.css + '\n' + mod.CSSGRID_STYLESHEET + '\n');
}

await mkdir('dist', { recursive: true });
if (watch) {
	for (const c of configs) {
		const ctx = await esbuild.context({
			...c,
			plugins: [...(c.plugins ?? []), ...(c.format === 'esm' ? [{ name: 'grid-css', setup: (b) => b.onEnd(() => gridCss().catch(console.error)) }] : [])],
		});
		await ctx.watch();
	}
	console.log('Watching for changes…');
} else {
	await Promise.all(configs.map((c) => esbuild.build(c)));
	await gridCss();
}
