import { newspaperSources } from "../feeds";
import { cleanText, fetchWithRetry, parseDate } from "./base";
import type { NewspaperScraper, ScrapedArticle } from "./types";

export class JoongangScraper implements NewspaperScraper {
	readonly name = newspaperSources.joongang;
	readonly origin = "https://www.joongang.co.kr";
	private readonly url = "https://www.joongang.co.kr/opinion/editorialcolumn";

	async scrape(): Promise<ScrapedArticle[]> {
		const response = await fetchWithRetry(this.url);
		const html = await response.text();
		return this.parse(html);
	}

	parse(html: string): ScrapedArticle[] {
		const articles: ScrapedArticle[] = [];

		// Primary pattern: ul.story_list > li with h2.headline > a
		const storyListMatch = html.match(/<ul[^>]*class="[^"]*story_list[^"]*"[^>]*>([\s\S]*?)<\/ul>/);

		if (storyListMatch) {
			const listHtml = storyListMatch[1];
			const liPattern = /<li[^>]*>([\s\S]*?)<\/li>/g;
			let liMatch: RegExpExecArray | null;

			while ((liMatch = liPattern.exec(listHtml)) !== null) {
				const article = this.parseListItem(liMatch[1]);
				if (article) {
					articles.push(article);
				}
			}
		}

		// Fallback pattern: .story_list .card
		if (articles.length === 0) {
			const cardPattern = /<div[^>]*class="[^"]*card[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g;
			let cardMatch: RegExpExecArray | null;

			while ((cardMatch = cardPattern.exec(html)) !== null) {
				const article = this.parseCardItem(cardMatch[1]);
				if (article) {
					articles.push(article);
				}
			}
		}

		return articles;
	}

	private parseListItem(liHtml: string): ScrapedArticle | null {
		// Extract link and title from h2.headline > a
		const headlineMatch = liHtml.match(
			/<h2[^>]*class="[^"]*headline[^"]*"[^>]*>\s*<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/,
		);
		return this.toArticle(liHtml, headlineMatch);
	}

	private parseCardItem(cardHtml: string): ScrapedArticle | null {
		return this.toArticle(cardHtml, cardHtml.match(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/));
	}

	/** Reads one entry whose link match holds the URL and the title markup. */
	private toArticle(html: string, link: RegExpMatchArray | null): ScrapedArticle | null {
		if (!link) return null;

		const title = cleanText(link[2]);
		const url = this.resolveUrl(link[1]);
		if (!title || !url) return null;

		return {
			title,
			url,
			// The listing shows no summary text; previews fill it later
			summary: null,
			published_at: this.extractDate(html),
			image_url: this.extractImage(html),
		};
	}

	private resolveUrl(rawUrl: string): string {
		if (rawUrl.startsWith("http")) {
			return rawUrl;
		}
		return `${this.origin}${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
	}

	private extractDate(html: string): string {
		// <p class="date">2026.03.14 00:34</p>
		const date = html.match(
			/<p[^>]*class="[^"]*date[^"]*"[^>]*>\s*(\d{4}\.\d{2}\.\d{2}\s+\d{2}:\d{2})\s*<\/p>/,
		);
		return parseDate(date?.[1]);
	}

	private extractImage(html: string): string | null {
		const image = html.match(/<img[^>]*src="([^"]*)"/);
		return image ? this.resolveUrl(image[1]) : null;
	}
}
