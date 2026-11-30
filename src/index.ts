/**
 * BlockFusion: a dependency-free WYSIWYG page-content editor built on rows,
 * columns and blocks. This module is the public entry point (the global
 * `BlockFusion` in the IIFE build).
 */
import { DEFAULT_BLOCKS, placeholder } from './blocks/defaults';
import { convertHTML, detectConverter, loadHTML, parseWith } from './converters/convert';
import { createGridConverter, spanParser } from './converters/grid';
import { builtinConverters, registerBuiltinConverters } from './converters/index';
import { getConverter, listConverters, registerConverter } from './converters/registry';
import { CSSGRID_STYLESHEET, cssGridStylesheet } from './converters/cssgrid';
import { Editor } from './editor';
import { History } from './history/history';
import * as model from './model/doc';
import { blockLineBreaks, cleanPaste, cleanPasteResult, textToHtml, textToTable } from './paste/clean';
import * as plugins from './plugins/index';
import { registerPlugin } from './plugins/index';
import { checkContent } from './plugins/checker';
import { checkHtml } from './a11y/page-check';
import { webSpeechDictation } from './plugins/dictation';
import { deleteRecord, purgeAll } from './plugins/drafts-store';
import type { EditorOptions, Plugin } from './types';
import { cachedBlock } from './edit/serialise';

registerBuiltinConverters();

export const version = '0.1.0';

const instances = new WeakMap<HTMLElement, Editor>();

/**
 * Create an editor on a <textarea> (kept in sync for form posts) or on any
 * element (its content becomes the initial value). `target` may be a selector.
 */
export function create(target: HTMLElement | string, options: EditorOptions = {}): Editor {
	const el = typeof target === 'string' ? document.querySelector<HTMLElement>(target) : target;
	if (!el) throw new Error(`BlockFusion: target "${String(target)}" not found`);
	instances.get(el)?.destroy();
	const editor = new Editor(el, options);
	instances.set(el, editor);
	editor.on('destroy', () => instances.delete(el));
	return editor;
}

/** The editor created on an element, if any. */
export function get(el: HTMLElement): Editor | undefined {
	return instances.get(el);
}

/**
 * Local drafts on this browser (docs/drafts.md). Neither needs a key, and
 * neither creates the database when there is none.
 * - clear(id): delete one draft (after the host has saved that document);
 * - purge(): delete every draft, e.g. from the login or logout page.
 */
export const drafts = Object.freeze({
	clear: (id: string): Promise<void> => deleteRecord(id),
	purge: (): Promise<void> => purgeAll(),
});

/**
 * Editor internals the browser tests check (not a stable API): the saved
 * HTML cached for a top-level block of a column, if it is cached.
 */
export const internals = Object.freeze({ cachedBlock });

/** Add a plugin to every editor created from now on (add-ons such as blockfusion-assistant call it). */
export function use(plugin: Plugin): void {
	registerPlugin(plugin);
}

export {
	blockLineBreaks,
	builtinConverters,
	checkContent,
	checkHtml,
	cleanPaste,
	cleanPasteResult,
	convertHTML,
	createGridConverter,
	CSSGRID_STYLESHEET,
	cssGridStylesheet,
	DEFAULT_BLOCKS,
	detectConverter,
	Editor,
	getConverter,
	History,
	listConverters,
	loadHTML,
	model,
	parseWith,
	placeholder,
	plugins,
	registerConverter,
	spanParser,
	textToHtml,
	textToTable,
	webSpeechDictation,
};

export type * from './types';
export type { Issue, IssueGroup, IssueLevel, RuleId } from './a11y/page-check';
export type { CheckOptions } from './plugins/checker';
export type { EditorAI } from './ai';
export type { Attrs, Block, Breakpoint, Col, Doc, Row, Span } from './model/types';
export type { WordCount } from './model/stats';
export type { Converter, ParseContext, RenderOptions } from './converters/types';
export type { GridConfig } from './converters/grid';
