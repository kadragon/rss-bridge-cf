import { cleanText, decodeEntities, toKstIso } from "../scrapers/base";
import type { ScrapedArticle } from "../scrapers/types";

// SvelteKit sends indexed data arrays in page nodes and deferred JSON lines.
function* dataArrays(text: string): Generator<unknown[]> {
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		let value: unknown;
		try {
			value = JSON.parse(line);
		} catch {
			continue;
		}
		if (!value || typeof value !== "object") continue;
		if ("data" in value && Array.isArray(value.data)) yield value.data;
		if ("nodes" in value && Array.isArray(value.nodes)) {
			for (const node of value.nodes) {
				if (Array.isArray(node?.data)) yield node.data;
			}
		}
	}
}

function deref(data: unknown[], index: unknown): unknown {
	return typeof index === "number" && index >= 0 ? data[index] : null;
}

function addPost(
	articles: Map<number, ScrapedArticle>,
	id: unknown,
	title: unknown,
	created: unknown,
) {
	if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || articles.has(id)) return;
	if (typeof title !== "string" || !title.trim() || typeof created !== "string") return;
	if (!/(?:GMT|UTC|Z|[+-]\d\d:?\d\d)$/i.test(created)) return;
	const iso = created.match(/^(\d{4})-(\d{2})-(\d{2})T/);
	if (iso && Number(iso[3]) > new Date(Date.UTC(Number(iso[1]), Number(iso[2]), 0)).getUTCDate())
		return;
	const date = new Date(created);
	if (!Number.isFinite(date.getTime())) return;
	articles.set(id, {
		title: title.trim(),
		url: `https://damoang.net/new/${id}`,
		published_at: toKstIso(date),
		summary: null,
		image_url: null,
	});
}

export function parsePostsFromResponse(text: string): ScrapedArticle[] {
	const articles = new Map<number, ScrapedArticle>();
	for (const data of dataArrays(text)) {
		const root = data[0];
		if (!root || typeof root !== "object" || !("postsData" in root)) continue;
		const group = deref(data, root.postsData);
		if (!group || typeof group !== "object" || !("posts" in group)) continue;
		const posts = deref(data, group.posts);
		if (!Array.isArray(posts)) continue;
		for (const index of posts) {
			const schema = deref(data, index);
			if (!schema || typeof schema !== "object") continue;
			const post = schema as Record<string, unknown>;
			if (deref(data, post.is_notice) || deref(data, post.deleted_at)) continue;
			addPost(
				articles,
				deref(data, post.id),
				deref(data, post.title),
				deref(data, post.created_at),
			);
			if (articles.size === 50) return [...articles.values()];
		}
	}
	return [...articles.values()];
}

export function parseContentFromResponse(text: string): string | null {
	for (const data of dataArrays(text)) {
		const root = data[0];
		if (!root || typeof root !== "object" || !("transformedPostContent" in root)) continue;
		const html = deref(data, root.transformedPostContent);
		if (typeof html !== "string") continue;
		return cleanText(html.replace(/<(?:br\b[^>]*|\/p|\/div|\/li)>/gi, " "));
	}
	return null;
}

export function parseDamoangRss(xml: string): ScrapedArticle[] {
	const articles = new Map<number, ScrapedArticle>();
	for (const [, row] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
		const link = row.match(/<link>([^<]+)<\/link>/i)?.[1].trim();
		const id = link?.match(/^https:\/\/damoang\.net\/new\/(\d+)\/?(?:[?#].*)?$/)?.[1];
		const title = row.match(/<title>([\s\S]*?)<\/title>/i)?.[1].trim();
		const date = row.match(/<pubDate>([^<]+)<\/pubDate>/i)?.[1].trim();
		if (id && title)
			addPost(
				articles,
				Number(id),
				title.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/)?.[1] ?? decodeEntities(title),
				date,
			);
		if (articles.size === 50) break;
	}
	return [...articles.values()];
}
