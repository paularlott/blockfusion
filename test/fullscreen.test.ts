import { describe, expect, it } from 'vitest';
import { create } from '../src/index';
import type { Editor } from '../src/editor';

async function make(opts = {}): Promise<Editor> {
	const ta = document.createElement('textarea');
	document.body.append(ta);
	const ed = create(ta, opts);
	const f = ed.canvas.iframe;
	const d = f.contentDocument!;
	d.open();
	d.write(f.srcdoc);
	d.close();
	f.dispatchEvent(new Event('load'));
	await ed.ready;
	return ed;
}

describe('full screen', () => {
	it('is off unless the option is set', async () => {
		const ed = await make();
		expect(ed.commands.has('fullscreen')).toBe(false);
		ed.destroy();
	});

	it('fills the window, makes the rest of the page inert, and goes back', async () => {
		const other = document.createElement('main');
		other.innerHTML = '<a href="#">Elsewhere</a>';
		document.body.prepend(other);
		const ed = await make({ fullscreen: true });
		const btn = ed.root.querySelector('.bf-toolbar [data-id="fullscreen"]')!;
		expect(btn.getAttribute('aria-pressed')).toBe('false');
		ed.exec('fullscreen');
		expect(ed.root.classList.contains('bf-fullscreen')).toBe(true);
		expect(other.hasAttribute('inert')).toBe(true);
		expect(ed.root.closest('[inert]')).toBeNull();
		expect(document.documentElement.style.overflow).toBe('hidden');
		expect(btn.getAttribute('aria-pressed')).toBe('true');
		ed.exec('fullscreen');
		expect(ed.root.classList.contains('bf-fullscreen')).toBe(false);
		expect(other.hasAttribute('inert')).toBe(false);
		expect(document.documentElement.style.overflow).toBe('');
		// Destroying while on puts the page back too
		ed.exec('fullscreen');
		ed.destroy();
		expect(other.hasAttribute('inert')).toBe(false);
		expect(document.documentElement.style.overflow).toBe('');
		other.remove();
	});
});

describe('full screen inside a contained ancestor', () => {
	it('lifts containment while on, and puts the ancestor\'s style back after', async () => {
		const box = document.createElement('form');
		box.setAttribute('style', 'container-type: inline-size; color: red');
		document.body.append(box);
		const ta = document.createElement('textarea');
		box.append(ta);
		const ed = create(ta, { fullscreen: true });
		const f = ed.canvas.iframe;
		const d = f.contentDocument!;
		d.open();
		d.write(f.srcdoc);
		d.close();
		f.dispatchEvent(new Event('load'));
		await ed.ready;
		ed.exec('fullscreen');
		expect(box.style.getPropertyValue('container-type')).toBe('normal');
		ed.exec('fullscreen');
		expect(box.getAttribute('style')).toBe('container-type: inline-size; color: red');
		ed.destroy();
		box.remove();
	});
});
