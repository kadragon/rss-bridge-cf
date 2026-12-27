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
	const cdataPattern = new RegExp(
		`<${tag}[^>]*>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*</${tag}>`,
		"i",
	);
	const cdataMatch = xml.match(cdataPattern);
	if (cdataMatch) return cdataMatch[1].trim();

	const simplePattern = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i");
	const simpleMatch = xml.match(simplePattern);
	return simpleMatch ? decodeEntities(simpleMatch[1].trim()) : null;
}
