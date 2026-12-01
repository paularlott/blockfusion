/** The built-in plugins, in toolbar order. */
import type { EditorOptions, Plugin } from '../types';
import { blocksPlugin } from './blocks';
import { checkerPlugin } from './checker';
import { dictationPlugin } from './dictation';
import { draftsPlugin } from './drafts';
import { embedsPlugin } from './embeds';
import { readAloudPlugin } from './read-aloud';
import { formattingPlugin } from './formatting';
import { findPlugin } from './find';
import { fullscreenPlugin } from './fullscreen';
import { helpPlugin } from './help';
import { historyPlugin } from './history';
import { insertPlugin } from './insert';
import { markdownPlugin } from './markdown';
import { outlinePlugin } from './outline';
import { statusbarPlugin } from './statusbar';
import { siteThemePlugin } from './site-theme';
import { sourcePlugin } from './source';
import { structurePlugin } from './structure';
import { tablePlugin } from './table';

/** Plugins added for every editor created afterwards (add-on bundles register here). */
const registered: Plugin[] = [];

/** Add a plugin to every editor created from now on. */
export function registerPlugin(plugin: Plugin): void {
	if (!registered.some((p) => p.id === plugin.id)) registered.push(plugin);
}

export function builtinPlugins(opts: EditorOptions): Plugin[] {
	return [
		historyPlugin,
		formattingPlugin,
		insertPlugin,
		tablePlugin,
		embedsPlugin(opts.embeds),
		dictationPlugin(opts),
		readAloudPlugin(opts),
		...registered,
		blocksPlugin(opts),
		structurePlugin,
		siteThemePlugin,
		...(opts.htmlSource !== false ? [sourcePlugin] : []),
		...(opts.markdown !== false ? [markdownPlugin] : []),
		findPlugin,
		outlinePlugin,
		checkerPlugin,
		helpPlugin,
		...(opts.fullscreen ? [fullscreenPlugin] : []),
		statusbarPlugin,
		...(opts.drafts ? [draftsPlugin(opts)] : []),
	];
}

export {
	blocksPlugin,
	checkerPlugin,
	dictationPlugin,
	draftsPlugin,
	embedsPlugin,
	findPlugin,
	formattingPlugin,
	fullscreenPlugin,
	helpPlugin,
	historyPlugin,
	insertPlugin,
	markdownPlugin,
	outlinePlugin,
	readAloudPlugin,
	siteThemePlugin,
	sourcePlugin,
	statusbarPlugin,
	structurePlugin,
	tablePlugin,
};
