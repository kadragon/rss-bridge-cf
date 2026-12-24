import { newspaperSources } from "../feeds";
import { parseRssItems, type RssItem } from "../parsers/rss";
import { fetchWithRetry, parseDate } from "./base";
import { toPlainSummary } from "./opinion";
import type { NewspaperScraper, ScrapedArticle } from "./types";

export class DongaScraper implements NewspaperScraper {
	readonly name = newspaperSources.donga;
	readonly origin = "https://www.donga.com";
	private readonly url = "https://rss.donga.com/editorials.xml";

	async scrape(): Promise<ScrapedArticle[]> {
		const response = await fetchWithRetry(this.url, {
			headers: { Accept: "application/rss+xml, application/xml, text/xml" },
		});
		const xml = await response.text();
		return this.parse(xml);
	}

	parse(xml: string): ScrapedArticle[] {
		return parseRssItems(xml).flatMap((item) => this.parseItem(item) ?? []);
	}

	private parseItem({ title, link, pubDate, description }: RssItem): ScrapedArticle | null {
		if (!title || !link) return null;

		const isSasul = title.includes("[사설]") || title.includes("사설");

		if (!isSasul) return null;

		const cleanTitle = title.replace(/^\[사설\]\s*/, "").trim();

		return {
			newspaper: this.name,
			title: cleanTitle || title,
			url: link,
			summary: toPlainSummary(description ?? undefined),
			published_at: parseDate(pubDate),
			image_url: null,
		};
	}
}
