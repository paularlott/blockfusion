import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
	clampPercent,
	classNameProblem,
	customClassesOf,
	customStyleOf,
	imageAlignOf,
	imageSizeOf,
	imageWidthPercent,
	managedClassProblem,
	parseClassList,
	removeImage,
	replaceImageSrc,
	setCustomClasses,
	setCustomStyle,
	styleProblem,
	setImageAlign,
	setImageSize,
	type ImageAlign,
} from '../src/commands/image';
import { fragment } from '../src/converters/html';
import { builtinConverters, registerBuiltinConverters } from '../src/converters/index';
import { getConverter } from '../src/converters/registry';
import type { Converter } from '../src/converters/types';
import type { Editor } from '../src/editor';
import { ImageBar, imageInRange } from '../src/ui/imagebar';

beforeAll(() => registerBuiltinConverters());
afterEach(() => {
	document.body.innerHTML = '';
});

const conv = (id: string) => getConverter(id)!;

/** Each framework's classes (and inline style) for left, right and centre. */
const ALIGN: Record<string, Record<'left' | 'right' | 'center', [string, string | null]>> = {
	bootstrap5: {
		left: ['float-start me-3 mb-3', null],
		right: ['float-end ms-3 mb-3', null],
		center: ['d-block mx-auto', null],
	},
	bootstrap6: {
		left: ['float-start me-3 mb-3', null],
		right: ['float-end ms-3 mb-3', null],
		center: ['d-block mx-auto', null],
	},
	bootstrap3: {
		left: ['pull-left', 'margin: 0px 1rem 1rem 0px;'],
		right: ['pull-right', 'margin: 0px 0px 1rem 1rem;'],
		center: ['center-block', null],
	},
	foundation6: {
		left: ['float-left', 'margin: 0px 1rem 1rem 0px;'],
		right: ['float-right', 'margin: 0px 0px 1rem 1rem;'],
		center: ['float-center', null],
	},
	foundation5: {
		left: ['left', 'margin: 0px 1rem 1rem 0px;'],
		right: ['right', 'margin: 0px 0px 1rem 1rem;'],
		center: ['img-center', 'display: block; margin-left: auto; margin-right: auto;'],
	},
	fusioncss: {
		left: ['pull-left', 'margin: 0px 1rem 1rem 0px;'],
		right: ['pull-right', 'margin: 0px 0px 1rem 1rem;'],
		center: ['block-center', 'display: block;'],
	},
	tailwind: {
		left: ['float-left mr-4 mb-4', null],
		right: ['float-right ml-4 mb-4', null],
		center: ['block mx-auto', null],
	},
	cssgrid: {
		left: ['bf-img-left', null],
		right: ['bf-img-right', null],
		center: ['bf-img-center', null],
	},
};

function image(attrs: Record<string, string> = {}): HTMLImageElement {
	const img = document.createElement('img');
	img.setAttribute('src', 'a.jpg');
	img.setAttribute('alt', 'A');
	for (const [k, v] of Object.entries(attrs)) img.setAttribute(k, v);
	return img;
}

describe('image alignment markup', () => {
	it('covers every built-in framework', () => {
		expect(Object.keys(ALIGN).sort()).toEqual(builtinConverters.map((c) => c.id).sort());
	});

	for (const id of Object.keys(ALIGN)) {
		describe(id, () => {
			for (const a of ['left', 'right', 'center'] as const) {
				const [cls, style] = ALIGN[id][a];
				it(`${a}: the framework's classes and style`, () => {
					const img = image({ class: 'rounded' });
					setImageAlign(img, a, conv(id));
					expect(img.className).toBe(`rounded ${cls}`);
					expect(img.getAttribute('style')).toBe(style);
					expect(imageAlignOf(img, conv(id))).toBe(a);
				});

				it(`${a}: maps to and from the neutral class, the inline style with it`, () => {
					const html = `<p><img src="a.jpg" alt="A" class="${cls}"${style ? ` style="${style}"` : ''}></p>`;
					const neutral = conv(id).mapHtml(html, 'in');
					expect(neutral).toBe(`<p><img src="a.jpg" alt="A" class="img-${a}"></p>`);
					expect(conv(id).mapHtml(neutral, 'out')).toBe(html);
				});

				it(`${a}: only on images`, () => {
					const html = `<div class="${cls}"><span class="${cls}">x</span></div>`;
					expect(conv(id).mapHtml(html, 'in')).toBe(html);
					const neutral = `<div class="img-${a}">x</div>`;
					expect(conv(id).mapHtml(neutral, 'out')).toBe(neutral);
				});
			}

			it('none takes the classes and style off again, keeping the rest', () => {
				const img = image({ class: 'rounded', style: 'max-width: 40%; height: auto' });
				for (const a of ['left', 'center', 'right', 'none'] as ImageAlign[]) setImageAlign(img, a, conv(id));
				expect(img.className).toBe('rounded');
				expect([img.style.length, img.style.maxWidth, img.style.height]).toEqual([2, '40%', 'auto']);
				expect(imageAlignOf(img, conv(id))).toBe('none');
			});
		});
	}

	it('keeps a margin the author set', () => {
		const img = image({ style: 'margin: 0px 2rem 2rem 0px;' });
		setImageAlign(img, 'left', conv('bootstrap5'));
		setImageAlign(img, 'none', conv('bootstrap5'));
		expect(img.style.margin).toBe('0px 2rem 2rem 0px');
	});

	it('leaves a bare float class from existing content alone, but reads it as aligned', () => {
		const html = '<p><img src="a.jpg" alt="A" class="float-start"></p>';
		const bs5 = conv('bootstrap5');
		expect(bs5.mapHtml(bs5.mapHtml(html, 'in'), 'out')).toBe(html);
		const img = image({ class: 'float-start' });
		expect(imageAlignOf(img, bs5)).toBe('left');
		setImageAlign(img, 'right', bs5);
		expect(img.className).toBe('float-end ms-3 mb-3');
		setImageAlign(img, 'none', bs5);
		expect(img.hasAttribute('class')).toBe(false);
	});

	it('replaces a partial set or a centring class with the new alignment', () => {
		const tw = conv('tailwind');
		const img = image({ class: 'block mx-auto mb-4' });
		expect(imageAlignOf(img, tw)).toBe('center');
		setImageAlign(img, 'left', tw);
		expect(img.className).toBe('mb-4 float-left mr-4');
	});

	it("keeps an image's own margin when converting", () => {
		const bs3 = conv('bootstrap3');
		const html = '<p><img src="a.jpg" alt="A" class="pull-left" style="margin: 0px 2rem 2rem 0px;"></p>';
		expect(bs3.mapHtml(bs3.mapHtml(html, 'in'), 'out')).toBe(html);
	});

	it('converts between frameworks, moving the margin into or out of the style', () => {
		const bs3 = conv('bootstrap3');
		const bs5 = conv('bootstrap5');
		const html3 = '<p><img src="a.jpg" alt="A" class="img-responsive pull-left" style="margin: 0px 1rem 1rem 0px;"></p>';
		const html5 = '<p><img src="a.jpg" alt="A" class="img-fluid float-start me-3 mb-3"></p>';
		expect(bs5.mapHtml(bs3.mapHtml(html3, 'in'), 'out')).toBe(html5);
		expect(bs3.mapHtml(bs5.mapHtml(html5, 'in'), 'out')).toBe(html3);
	});

	it('loads markup from another framework with the margin it needs', () => {
		const html5 = '<div class="row"><div class="col-12"><p><img src="a.jpg" alt="A" class="float-end ms-3 mb-3"></p></div></div>';
		const bs3 = conv('bootstrap3');
		const doc = conv('bootstrap5').parse(fragment(html5));
		expect(bs3.render(doc)).toContain('<img src="a.jpg" alt="A" class="pull-right" style="margin: 0px 0px 1rem 1rem;">');
		expect(doc.rows[0].cols[0].html).toBe('<p><img src="a.jpg" alt="A" class="img-right"></p>');
	});

	it('the CSS grid stylesheet styles the alignment classes', () => {
		const css = conv('cssgrid').stylesheet!;
		expect(css).toContain('.bf-img-left{float:left;margin:0 1rem 1rem 0}');
		expect(css).toContain('.bf-img-right{float:right;margin:0 0 1rem 1rem}');
		expect(css).toContain('.bf-img-center{display:block;margin-left:auto;margin-right:auto}');
	});

	it('a converter without alignment classes keeps the neutral ones, styled inline', () => {
		const custom: Converter = { ...conv('bootstrap5'), toFramework: (t) => t, toNeutral: (t) => t, imageAlignStyle: undefined };
		const img = image();
		setImageAlign(img, 'right', custom);
		expect(img.className).toBe('img-right');
		expect(img.getAttribute('style')).toBe('margin: 0px 0px 1rem 1rem;');
	});
});

describe('image size', () => {
	it('a share of the column is width with height auto, the natural size as a hint', () => {
		const img = image({ width: '300' });
		setImageSize(img, { percent: 40 }, { width: 1200, height: 800 });
		expect(img.getAttribute('style')).toBe('width: 40%; height: auto;');
		expect(img.getAttribute('width')).toBe('1200');
		expect(img.getAttribute('height')).toBe('800');
		expect(imageWidthPercent(img)).toBe(40);
		expect(imageSizeOf(img)).toEqual({ percent: 40 });
	});

	it('drops the size attributes when the natural size is unknown', () => {
		const img = image({ width: '300', height: '200' });
		setImageSize(img, { percent: 50 }, null);
		expect(img.hasAttribute('width')).toBe(false);
		expect(img.hasAttribute('height')).toBe(false);
	});

	it('rounds and keeps a percentage between 5 and 100', () => {
		expect(clampPercent(0.4)).toBe(5);
		expect(clampPercent(40.6)).toBe(41);
		expect(clampPercent(180)).toBe(100);
		const img = image();
		setImageSize(img, { percent: 2 }, null);
		expect(img.style.width).toBe('5%');
	});

	it('pixels are the width attribute with a height in proportion, and no percentage', () => {
		const img = image({ style: 'max-width: 40%; height: auto; border: 1px solid red' });
		setImageSize(img, { px: 300 }, { width: 1200, height: 800 });
		expect(img.getAttribute('width')).toBe('300');
		expect(img.getAttribute('height')).toBe('200');
		expect(img.style.width).toBe('');
		expect(img.style.border).toBe('1px solid red');
		expect(imageSizeOf(img)).toEqual({ px: 300 });
	});

	it('the original size has the natural size as a hint, always with height auto', () => {
		const img = image({ style: 'max-width: 40%; height: auto' });
		setImageSize(img, null, { width: 64, height: 48 });
		expect(img.getAttribute('style')).toBe('height: auto;');
		expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual(['64', '48']);
		expect(imageSizeOf(img)).toBeNull();
		setImageSize(img, null, null);
		expect(img.hasAttribute('style') || img.hasAttribute('width') || img.hasAttribute('height')).toBe(false);
	});

	it("an unchanged pixel width keeps the author's height", () => {
		const img = image({ width: '300', height: '120' });
		setImageSize(img, { px: 300 }, { width: 1200, height: 800 });
		expect(img.getAttribute('height')).toBe('120');
		setImageSize(img, { px: 600 }, { width: 1200, height: 800 });
		expect(img.getAttribute('height')).toBe('400');
	});

	it('replacing the file keeps alt, classes and size', () => {
		const img = image({ class: 'img-fluid float-start me-3 mb-3', style: 'max-width: 30%; height: auto', width: '100', height: '100' });
		replaceImageSrc(img, 'b.jpg', { width: 800, height: 600 });
		expect(img.getAttribute('src')).toBe('b.jpg');
		expect(img.getAttribute('alt')).toBe('A');
		expect(img.className).toBe('img-fluid float-start me-3 mb-3');
		expect(img.style.width).toBe('30%');
		expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual(['800', '600']);
	});
});

describe("the author's own image classes", () => {
	const img = (cls: string) => {
		const el = document.createElement('img');
		el.setAttribute('class', cls);
		document.body.append(el);
		return el;
	};

	it('are the classes besides alignment, fit and the editor markers', () => {
		const b5 = conv('bootstrap5');
		expect(customClassesOf(img('float-start me-3 mb-3 img-fluid rounded shadow bf-selected'), b5)).toEqual(['rounded', 'shadow']);
		// mb-3 is the author's when the image isn't aligned
		expect(customClassesOf(img('mb-3 img-fluid'), b5)).toEqual(['mb-3']);
	});

	it('replace the old ones and keep alignment, fit and markers in place', () => {
		const b5 = conv('bootstrap5');
		const el = img('float-end ms-3 mb-3 old img-fluid bf-selected');
		setCustomClasses(el, ['photo', 'mb-3', 'photo'], b5);
		expect(el.getAttribute('class')).toBe('float-end ms-3 mb-3 img-fluid bf-selected photo');
		expect(imageAlignOf(el, b5)).toBe('right');
		setCustomClasses(el, [], b5);
		expect(el.getAttribute('class')).toBe('float-end ms-3 mb-3 img-fluid bf-selected');
		const bare = img('only');
		setCustomClasses(bare, [], b5);
		expect(bare.hasAttribute('class')).toBe(false);
	});

	it('are typed separated by spaces or commas, each once', () => {
		expect(parseClassList('  a b,c  a\n d ')).toEqual(['a', 'b', 'c', 'd']);
		expect(parseClassList('   ')).toEqual([]);
	});

	it('refuse characters a class attribute would break on, and bf- names', () => {
		expect(classNameProblem('md:w-1/2')).toBeNull();
		expect(classNameProblem('a"b')).not.toBeNull();
		expect(classNameProblem('x<y')).not.toBeNull();
		expect(classNameProblem('bf-x')).not.toBeNull();
	});

	it("point the author to Align for classes that do the editor's work", () => {
		const b5 = conv('bootstrap5');
		expect(managedClassProblem(['float-start'], b5)).toMatch(/Align/);
		expect(managedClassProblem(['d-block', 'mx-auto'], b5)).toMatch(/Align/);
		expect(managedClassProblem(['img-fluid'], b5)).not.toBeNull();
		expect(managedClassProblem(['mx-auto', 'mb-3', 'rounded'], b5)).toBeNull();
	});
});

describe("the author's own image style", () => {
	const img = (cls: string, style: string) => {
		const el = document.createElement('img');
		if (cls) el.setAttribute('class', cls);
		el.setAttribute('style', style);
		document.body.append(el);
		return el;
	};

	it('is the style besides the size and the alignment margin', () => {
		const b3 = conv('bootstrap3');
		const el = img('pull-left', 'width: 40%; height: auto; margin: 0px 1rem 1rem 0px; border-radius: 8px');
		expect(customStyleOf(el, b3)).toBe('border-radius: 8px;');
		// A margin of the author's own on an aligned image is theirs
		expect(customStyleOf(img('pull-left', 'margin: 2rem'), b3)).toBe('margin: 2rem;');
	});

	it('replaces the old style and keeps the size and alignment style', () => {
		const b3 = conv('bootstrap3');
		const el = img('pull-left', 'width: 40%; height: auto; margin: 0px 1rem 1rem 0px; opacity: 0.5');
		setCustomStyle(el, 'border-radius: 8px; box-shadow: none !important', b3);
		expect(el.style.width).toBe('40%');
		expect(el.style.height).toBe('auto');
		expect(el.style.marginRight).toBe('1rem');
		expect(el.style.opacity).toBe('');
		expect(el.style.getPropertyPriority('box-shadow')).toBe('important');
		// The author's margin, then taken away: the alignment's comes back
		setCustomStyle(el, 'margin: 3rem', b3);
		expect(el.style.marginRight).toBe('3rem');
		setCustomStyle(el, '', b3);
		expect(el.style.marginRight).toBe('1rem');
	});

	it('takes nothing off an image with no style of its own', () => {
		const el = img('', '');
		el.removeAttribute('style');
		setCustomStyle(el, '', conv('bootstrap5'));
		expect(el.hasAttribute('style')).toBe(false);
	});

	it('refuses what isn\'t a declaration, and what the editor sets', () => {
		expect(styleProblem('')).toBeNull();
		expect(styleProblem('border-radius: 8px; opacity: 0.5;')).toBeNull();
		expect(styleProblem('border-radius 8px')).toMatch(/property: value/);
		expect(styleProblem('width: 50%')).toMatch(/Width field/);
		expect(styleProblem('float: left')).toMatch(/Align/);
		expect(styleProblem('colr: red')).toMatch(/understands/);
	});
});

describe('image selection and removal', () => {
	it('finds an image selected on its own, not one with text around it', () => {
		document.body.innerHTML = '<p id="p">Before <img src="a.jpg" alt="A"> after</p>';
		const p = document.getElementById('p')!;
		const img = p.querySelector('img')!;
		const r = document.createRange();
		r.selectNode(img);
		expect(imageInRange(r)).toBe(img);
		r.setStart(p.firstChild!, 3);
		expect(imageInRange(r)).toBeNull();
		r.collapse(true);
		expect(imageInRange(r)).toBeNull();
	});

	it('removes an image with the link that only wrapped it, leaving a line to type on', () => {
		document.body.innerHTML = '<div id="c"><p><a href="/x"><img src="a.jpg" alt="A"></a></p><p>Next</p></div>';
		const img = document.querySelector('img')!;
		const caret = removeImage(img);
		expect(document.getElementById('c')!.innerHTML).toBe('<p><br></p><p>Next</p>');
		expect(caret.collapsed).toBe(true);
	});
});

/** Enough of an editor for the image bar, with the canvas as the test document. */
function fakeEditor(converter = 'bootstrap5') {
	document.body.innerHTML = '<div id="root"></div><div data-bf-content="c1" tabindex="0"><p>Text <img src="a.jpg" alt="A cat" class="img-fluid"> more</p></div>';
	const root = document.getElementById('root')!;
	const content = document.querySelector<HTMLElement>('[data-bf-content]')!;
	const steps: string[] = [];
	const said: string[] = [];
	const listeners: Array<() => void> = [];
	const ed = {
		root,
		converter: conv(converter),
		selectedImage: null as HTMLImageElement | null,
		media: null,
		options: { fluidImages: true },
		imageDialogHooks: [],
		announce: (m: string) => said.push(m),
		on: (_: string, fn: () => void) => (listeners.push(fn), () => {}),
		focusCanvas: () => content.focus(),
		runText: (label: string, fn: (d: Document, c: HTMLElement, id: string) => void) => {
			fn(document, content, 'c1');
			steps.push(label);
			listeners.forEach((l) => l());
			return true;
		},
		canvas: {
			ready: Promise.resolve(),
			doc: document,
			win: window,
			iframe: document.createElement('iframe'),
			colOf: (n: Node) => ((n as Element).closest?.('[data-bf-content]') ? 'c1' : null),
			saveSelection: () => {},
		},
	};
	// jsdom has no layout: give the canvas and the image a place on screen
	const rect = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top, toJSON() {} }) as DOMRect;
	ed.canvas.iframe.getBoundingClientRect = () => rect(0, 0, 800, 600);
	content.querySelector('img')!.getBoundingClientRect = () => rect(20, 100, 200, 100);
	const bar = new ImageBar(ed as unknown as Editor);
	return { ed, bar, steps, said, img: content.querySelector('img')!, content };
}

describe('image bar', () => {
	it('is a labelled toolbar with one tab stop, shown for the selected image', () => {
		const { bar, ed, img } = fakeEditor();
		expect(bar.el.getAttribute('role')).toBe('toolbar');
		expect(bar.el.getAttribute('aria-label')).toBe('Image');
		expect(bar.el.hidden).toBe(true);
		bar.select(img, { selectNode: true });
		expect(ed.selectedImage).toBe(img);
		expect(img.classList.contains('bf-selected')).toBe(true);
		expect(bar.el.hidden).toBe(false);
		const buttons = Array.from(bar.el.querySelectorAll('button'));
		const shown = () => buttons.map((b) => b.getAttribute('aria-label') ?? b.textContent);
		// Edit… changes the address, or picks a new file with the host's file manager
		expect(shown()).toEqual(['Edit…', 'Align: None', 'Size: Original', 'Remove image']);
		expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1);
		// Remove is the bin icon, apart from the rest
		const remove = buttons.find((b) => b.getAttribute('aria-label') === 'Remove image')!;
		expect(remove.querySelector('svg')).not.toBeNull();
		expect(remove.previousElementSibling?.getAttribute('role')).toBe('separator');
		bar.select(null);
		expect(bar.el.hidden).toBe(true);
		expect(img.hasAttribute('class') && img.classList.contains('bf-selected')).toBe(false);
	});

	it('Alt+F10 goes in, arrow keys move, Escape goes back to the image', () => {
		const { bar, img, content } = fakeEditor();
		expect(bar.enter()).toBe(false);
		bar.select(img, { selectNode: true });
		expect(bar.enter()).toBe(true);
		const buttons = Array.from(bar.el.querySelectorAll('button'));
		expect(document.activeElement).toBe(buttons[0]);
		// Pressed again from inside, the main toolbar takes it
		expect(bar.enter()).toBe(false);
		buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
		expect(document.activeElement).toBe(buttons[3]);
		expect(buttons[3].tabIndex).toBe(0);
		buttons[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(document.activeElement).toBe(content);
		expect(document.getSelection()!.getRangeAt(0).cloneContents().firstChild).toMatchObject({ tagName: 'IMG' });
	});

	it('announces an image selected from the keyboard', () => {
		const { bar, img, said } = fakeEditor();
		bar.select(img, { announce: true });
		expect(said.pop()).toBe('Image: A cat selected. Press Alt+F10 for image tools.');
	});

	it('aligns and sizes as one undo step each, and says what happened', () => {
		const { bar, img, steps, said } = fakeEditor('bootstrap3');
		bar.select(img, { selectNode: true });
		bar.align('left');
		expect(img.className).toContain('pull-left');
		expect(img.style.marginRight).toBe('1rem');
		bar.resize({ percent: 50 });
		expect(img.style.width).toBe('50%');
		expect(steps).toEqual(['Align image', 'Resize image']);
		expect(said).toEqual(['Image aligned left', 'Image width 50% of the column']);
		expect(bar.el.textContent).toContain('Align: Left');
		expect(bar.el.textContent).toContain('Size: 50%');
	});

	it('Remove takes the image out and hides the bar', () => {
		const { bar, img, steps, said, content } = fakeEditor();
		bar.select(img, { selectNode: true });
		const remove = Array.from(bar.el.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === 'Remove image')!;
		remove.click();
		expect(content.querySelector('img')).toBeNull();
		expect(steps).toEqual(['Remove image']);
		expect(said).toEqual(['Image removed']);
		expect(bar.el.hidden).toBe(true);
	});

	it('hides when the image goes from the content', () => {
		const { bar, ed, img } = fakeEditor();
		bar.select(img);
		img.remove();
		ed.runText('Typing', () => {});
		expect(bar.el.hidden).toBe(true);
		expect(ed.selectedImage).toBeNull();
	});

	it('never puts its own markup in the content', () => {
		const { bar, img, content } = fakeEditor();
		bar.select(img, { selectNode: true });
		bar.align('center');
		expect(content.querySelector('.bf-imagebar, .bf-imghandle')).toBeNull();
		vi.restoreAllMocks();
	});
});

describe('image dialog preview', () => {
	it('shows the address as it is entered, and says when it does not load', async () => {
		const { imagePreview } = await import('../src/ui/dialogs/image');
		const src = document.createElement('input');
		document.body.append(src);
		const preview = imagePreview(src);
		document.body.append(preview.el);
		const img = preview.el.querySelector('img')!;
		const status = preview.el.querySelector('[role="status"]')!;
		expect(img.getAttribute('alt')).toBe('');
		expect(status.textContent).toBe('');

		src.value = 'missing.png';
		src.dispatchEvent(new Event('change'));
		expect(status.textContent).toBe('Loading preview…');
		img.dispatchEvent(new Event('error'));
		expect(status.textContent).toBe('No image could be loaded from this address. Check it, or choose another file.');
		expect(status.className).toBe('bf-error');
		expect(img.hidden).toBe(true);

		src.value = 'photo.jpg';
		src.dispatchEvent(new Event('change'));
		Object.defineProperty(img, 'naturalWidth', { value: 800, configurable: true });
		Object.defineProperty(img, 'naturalHeight', { value: 600, configurable: true });
		img.dispatchEvent(new Event('load'));
		expect(status.textContent).toBe('Preview: 800 × 600 pixels.');
		expect(status.className).toBe('bf-hint');
		expect(img.hidden).toBe(false);
		expect(preview.natural('photo.jpg')).toEqual({ width: 800, height: 600 });
		expect(preview.natural('other.jpg')).toBeNull();
		preview.destroy();
	});
});
