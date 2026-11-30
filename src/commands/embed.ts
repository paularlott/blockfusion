/**
 * Embeds from allowed sites: share addresses to player addresses (YouTube,
 * Vimeo and the host's own providers), and the iframe that shows them. Only
 * listed sites are accepted; any other iframe is code (an HTML code block).
 */
import { NEUTRAL_EMBED, neutralRatioClass, type EmbedRatio } from '../converters/embed';
import { fragment } from '../converters/html';
import type { EmbedProvider } from '../types';

/** "90", "90s", "1m30s", "1h2m" as seconds (0 when blank or not a time). */
export function seconds(t: string | null | undefined): number {
	if (!t) return 0;
	if (/^\d+$/.test(t)) return Number(t);
	const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
	return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

const query = (q: URLSearchParams) => (q.toString() ? `?${q}` : '');
const hashParam = (u: URL, k: string) => new URLSearchParams(u.hash.slice(1)).get(k);

/** YouTube: watch, youtu.be, shorts, live, embed and playlist links, with a start time. */
function youtubeEmbed(_m: RegExpExecArray, u: URL) {
	const p = u.pathname.split('/').filter(Boolean);
	const list = u.searchParams.get('list');
	const q = new URLSearchParams();
	const okList = !!list && /^[\w-]+$/.test(list);
	if (p[0] === 'playlist' || p[1] === 'videoseries') {
		if (!okList) return null;
		q.set('list', list!);
		return `https://www.youtube-nocookie.com/embed/videoseries${query(q)}`;
	}
	const id = u.hostname.endsWith('youtu.be') ? p[0] : p[0] === 'watch' ? u.searchParams.get('v') : /^(embed|shorts|live|v)$/.test(p[0] ?? '') ? p[1] : null;
	if (!id || !/^[\w-]{11}$/.test(id)) return null;
	const start = seconds(u.searchParams.get('t') ?? u.searchParams.get('start') ?? hashParam(u, 't'));
	if (start) q.set('start', String(start));
	if (okList) q.set('list', list!);
	return { src: `https://www.youtube-nocookie.com/embed/${id}${query(q)}`, ratio: p[0] === 'shorts' ? ('9x16' as const) : undefined };
}

/** Vimeo: page, channel, showcase and player links, unlisted ones with their hash, and #t= start times. */
function vimeoEmbed(_m: RegExpExecArray, u: URL) {
	const p = u.pathname.split('/').filter(Boolean);
	const player = u.hostname.startsWith('player.');
	// The number after "video(s)/" in a showcase or group, else the first number in the path
	const v = p.findIndex((s) => s === 'video' || s === 'videos');
	const i = v >= 0 ? v + 1 : player ? -1 : p.findIndex((s) => /^\d+$/.test(s));
	const id = p[i];
	if (i < 0 || !/^\d+$/.test(id ?? '')) return null;
	const hash = u.searchParams.get('h') ?? (!player && /^[0-9a-f]{6,}$/i.test(p[i + 1] ?? '') ? p[i + 1] : null);
	const q = new URLSearchParams();
	if (hash && /^[0-9a-f]+$/i.test(hash)) q.set('h', hash);
	// No tracking cookies, as youtube-nocookie
	q.set('dnt', '1');
	const t = seconds(hashParam(u, 't'));
	return `https://player.vimeo.com/video/${id}${query(q)}${t ? `#t=${t}s` : ''}`;
}

const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation';

export const BUILTIN_PROVIDERS: EmbedProvider[] = [
	{
		name: 'YouTube',
		pattern: /^https?:\/\/(?:(?:www|m|music)\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\//i,
		embed: youtubeEmbed,
		allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share',
	},
	{
		name: 'Vimeo',
		pattern: /^https?:\/\/(?:(?:www|player)\.)?vimeo\.com\//i,
		embed: vimeoEmbed,
		allow: 'autoplay; fullscreen; picture-in-picture; clipboard-write; encrypted-media',
	},
];

/** What an allowed address embeds as. */
export interface EmbedSpec {
	src: string;
	title: string;
	ratio: EmbedRatio;
	provider?: EmbedProvider;
}

export interface EmbedMatch {
	provider: EmbedProvider;
	src: string;
	ratio: EmbedRatio;
	title?: string;
}

/** An http(s) URL without credentials, or null. A bare "youtu.be/…" gets https. */
export function webUrl(text: string, base?: string): URL | null {
	let t = text.trim();
	if (/^[\w-]+(\.[\w-]+)+\//.test(t)) t = 'https://' + t;
	try {
		const u = new URL(t, base);
		return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u : null;
	} catch {
		return null;
	}
}

/** What the text of a pasted or typed address holds: the address itself, or the src of pasted embed code. */
export function addressIn(text: string): { url: string; title?: string } {
	const t = text.trim();
	if (!/^<iframe\b/i.test(t)) return { url: t };
	const frame = fragment(t).querySelector('iframe');
	return { url: frame?.getAttribute('src') ?? '', title: frame?.getAttribute('title') ?? undefined };
}

/** The provider that allows an address, and the player address it becomes; null when none does. */
export function resolveEmbed(text: string, providers: EmbedProvider[]): EmbedMatch | null {
	const u = webUrl(text);
	if (!u) return null;
	for (const provider of providers) {
		const m = provider.pattern.exec(u.href);
		if (!m) continue;
		const out = typeof provider.embed === 'string' ? provider.embed.replace(/\$(\d)/g, (_x, n: string) => m[Number(n)] ?? '') : provider.embed(m, u);
		const res = typeof out === 'string' ? { src: out } : out;
		const src = res && webUrl(res.src);
		if (res && src) return { provider, src: src.href, ratio: ('ratio' in res && res.ratio) || provider.ratio || '16x9', title: 'title' in res ? res.title : undefined };
	}
	return null;
}

/**
 * The provider an embedded player address belongs to, if any (for its name):
 * one that accepts it, or whose embed template it starts like.
 */
export function providerOf(src: string, providers: EmbedProvider[]): EmbedProvider | undefined {
	return resolveEmbed(src, providers)?.provider ?? providers.find((p) => typeof p.embed === 'string' && !!src && src.startsWith(p.embed.split('$')[0]));
}

/** "YouTube video", "map": what an embed is called. */
export const kindOf = (p?: EmbedProvider) => p?.kind ?? 'video';

/** The neutral markup for an embed: a wrapper of the chosen shape holding the iframe. */
export function buildEmbed(doc: Document, spec: EmbedSpec): HTMLElement {
	const wrap = doc.createElement('div');
	wrap.className = `${NEUTRAL_EMBED} ${neutralRatioClass(spec.ratio)}`;
	wrap.append(setFrame(doc.createElement('iframe'), spec));
	return wrap;
}

/** Point an iframe at an embed: its address, title and the provider's sandbox and permissions. */
export function setFrame(frame: HTMLIFrameElement, spec: Pick<EmbedSpec, 'src' | 'title' | 'provider'>): HTMLIFrameElement {
	const p = spec.provider;
	const attrs: Record<string, string | null> = {
		src: spec.src,
		title: spec.title,
		loading: 'lazy',
		referrerpolicy: p?.referrerPolicy ?? 'strict-origin-when-cross-origin',
		allow: p?.allow ?? null,
		allowfullscreen: p?.fullscreen === false ? null : '',
		sandbox: p?.sandbox === false ? null : (p?.sandbox ?? SANDBOX),
		style: frame.getAttribute('style') ?? 'border: 0',
	};
	// A new provider's settings replace the old one's
	if (p) for (const [k, v] of Object.entries(attrs)) v === null ? frame.removeAttribute(k) : frame.setAttribute(k, v);
	else for (const k of ['src', 'title'] as const) frame.setAttribute(k, attrs[k]!);
	return frame;
}
