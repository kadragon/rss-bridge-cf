import { decodeEntities } from "../scrapers/base";

export interface RssItem {
	title: string | null;
	link: string | null;
	pubDate: string | null;
	description: string | null;
}

/** Reads items in document order. Entities are decoded except inside CDATA. */
export function parseRssItems(xml: string): RssItem[] {
	return Array.from(xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi), ([, item]) => ({
		title: extractTag(item, "title"),
		link: extractTag(item, "link"),
		pubDate: extractTag(item, "pubDate"),
		description: extractTag(item, "description"),
	}));
}

function extractTag(xml: string, tag: string): string | null {
	// Skip CDATA belonging to other fields. Descriptions can include HTML link and title tags.
	const pattern = new RegExp(
		String.raw`<!\[CDATA\[[\s\S]*?\]\]>|<${tag}(?:\s[^>]*)?>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>\s*|([\s\S]*?))</${tag}>`,
		"gi",
	);
	for (const [, literal, text] of xml.matchAll(pattern)) {
		if (literal !== undefined) return literal.trim();
		if (text !== undefined) return decodeEntities(text).trim();
	}
	return null;
}
