/**
 * Rich text operations on the canvas selection. They run inside
 * `editor.runText()` so each is one undo step. Browser editing commands do
 * the heavy lifting; font, size and colour use a marker so the result is a
 * clean <span style> rather than legacy <font> tags.
 *
 * The commands live in inline.ts (bold, italic, fonts, colours), block.ts
 * (block type, lists, indent, quotes, alignment), link.ts, image.ts and
 * normalise-legacy.ts (the clean-up passes run around browser edits). This
 * file keeps the helpers they share and re-exports them all.
 */
import type { Editor } from '../editor';
import { blockCommand } from './normalise-legacy';

/** Selection node inside a rich column, or null. */
export function selectionNode(editor: Editor): Node | null {
	const r = editor.canvas.range;
	if (!r || !editor.canvas.selectionCol) return null;
	// A selection set around elements (e.g. after styling) starts at a child.
	if (!r.collapsed && r.startContainer.nodeType === 1) {
		const child = r.startContainer.childNodes[r.startOffset];
		if (child) return child;
	}
	return r.startContainer;
}

export function elementOf(node: Node | null): Element | null {
	return node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null;
}

/** Commands that change blocks, not text: any style they put on a span is the browser's. */
const BLOCK_COMMANDS = /^(insertUnorderedList|insertOrderedList|indent|outdent|formatBlock)$/;

export function exec(editor: Editor, label: string, cmd: string, value?: string): boolean {
	return editor.runText(label, (d, content) => (BLOCK_COMMANDS.test(cmd) ? blockCommand(d, content, cmd, value) : void d.execCommand(cmd, false, value)));
}

/** Blocks that hold a line of text and take an alignment of their own. */
export const ALIGNABLE = 'p,h1,h2,h3,h4,h5,h6,li,td,th,caption,dt,dd,pre,figcaption,address,summary,blockquote,div';

export { toggleInline, inlineState, typeOutsideStyles, commandState, currentStyle, applyInlineStyle, clearFormatting } from './inline';
export { align, indent, currentBlock, inBlockquote, setBlock, toggleBlockquote, quoteEnter } from './block';
export { linkAtSelection, applyLink, removeLink, type LinkSpec } from './link';
export { fluidImage, insertImage, applyImage, type ImageSpec } from './image';
export {
	snapshotSpans,
	tidySpans,
	authorSpaces,
	tidyEdgeSpaces,
	trailingSpaces,
	blocksAroundSelection,
	blockCommand,
	semanticInline,
	trailingBreaks,
	looseBreaks,
	normaliseContent,
	type SpanSnapshot,
	type TidyOptions,
} from './normalise-legacy';
