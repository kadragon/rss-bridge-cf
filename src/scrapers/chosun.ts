import { newspaperSources } from "../feeds";
import { parseRssItems } from "../parsers/rss";
import { cleanText, fetchWithRetry, parseDate } from "./base";
import type { NewspaperScraper, ScrapedArticle } from "./types";

const CHOSUN_BASE = "https://www.chosun.com";
const EDITORIAL_PATH = "/opinion/editorial/";
const API_URL = `${CHOSUN_BASE}/pf/api/v3/content/fetch/story-feed?query=${encodeURIComponent(
	JSON.stringify({
		excludeContentTypes: "gallery, video",
		expandRelated: true,
		includeContentTypes: "story",
		// The API answers with no articles when the section ends in a slash
		includeSections: "/opinion/editorial",
		size: 20,
	}),
)}`;
const EDITORIAL_PAGE_URL = `${CHOSUN_BASE}${EDITORIAL_PATH}`;
const GOOGLE_NEWS_RSS_URL =
	"https://news.google.com/rss/search?q=site:chosun.com+%EC%82%AC%EC%84%A4&hl=ko&gl=KR&ceid=KR:ko";

interface ArcArticle {
	headlines?: { basic?: string };
	canonical_url?: string;
	website_url?: string;
	description?: { basic?: string };
	first_publish_date?: string;
	display_date?: string;
	publish_date?: string;
	promo_items?: {
		basic?: { url?: string };
	};
}

interface ArcApiResponse {
	content_elements?: ArcArticle[];
}

export class ChosunScraper implements NewspaperScraper {
	readonly name = newspaperSources.chosun;
	readonly origin = CHOSUN_BASE;

	async scrape(): Promise<ScrapedArticle[]> {
		const apiArticles = await this.tryListing("API", async () => {
			const response = await fetchWithRetry(API_URL, {
				headers: { Accept: "application/json" },
			});
			return this.parseApi(await response.json());
		});
		if (apiArticles.length > 0) return apiArticles;

		// HTML page with cached story feeds or links
		const pageArticles = await this.tryListing("editorial page", async () => {
			const response = await fetchWithRetry(EDITORIAL_PAGE_URL);
			return this.parse(await response.text());
		});
		if (pageArticles.length > 0) return pageArticles;

		throw new Error("No editorials in the publisher listings");
	}

	/** Google News search, whose links are wrapper URLs instead of publisher URLs. */
	async scrapeFallback(): Promise<ScrapedArticle[]> {
		const articles = await this.tryListing("Google News", async () => {
			const response = await fetchWithRetry(GOOGLE_NEWS_RSS_URL, {
				headers: { Accept: "application/rss+xml, application/xml, text/xml" },
			});
			return this.parseGoogleRss(await response.text());
		});
		if (articles.length > 0) return articles;

		throw new Error("No editorials in the publisher listings or Google News");
	}

	private async tryListing(
		label: string,
		read: () => Promise<ScrapedArticle[]>,
	): Promise<ScrapedArticle[]> {
		try {
			const articles = await read();
			if (articles.length === 0) console.warn(`[CRON] ${this.name}: ${label} listed no editorials`);
			return articles;
		} catch (error) {
			console.warn(`[CRON] ${this.name}: ${label} failed`, error);
			return [];
		}
	}

	parseApi(json: unknown): ScrapedArticle[] {
		if (!json || typeof json !== "object") return [];

		return this.parseArcArticles((json as ArcApiResponse).content_elements ?? []);
	}

	private parseArcArticles(elements: ArcArticle[]): ScrapedArticle[] {
		const articles: ScrapedArticle[] = [];
		for (const item of elements) {
			const article = this.parseArcArticle(item);
			if (article) articles.push(article);
		}
		return articles;
	}

	private parseArcArticle(item: ArcArticle): ScrapedArticle | null {
		const title = item.headlines?.basic;
		const path = item.canonical_url ?? item.website_url;
		if (!title || !path) return null;

		if (!path.includes("/opinion/editorial/")) {
			return null;
		}

		const url = path.startsWith("http") ? path : `${CHOSUN_BASE}${path}`;
		const summary = item.description?.basic ?? null;
		const dateStr = item.first_publish_date ?? item.display_date ?? item.publish_date;
		const imageUrl = item.promo_items?.basic?.url ?? null;

		return {
			title: this.cleanTitle(title),
			url,
			summary: summary ? summary.slice(0, 200) : null,
			published_at: parseDate(dateStr),
			image_url: imageUrl,
		};
	}

	parse(html: string): ScrapedArticle[] {
		// The page renders its list from the story feeds cached in a script
		const cached = this.extractFromContentCache(this.extractFusionContentCache(html));
		return cached.length > 0 ? cached : this.parseFromAnchors(html);
	}

	private extractFusionContentCache(html: string): unknown | null {
		const match = html.match(/Fusion\.contentCache\s*=\s*\{/);
		if (!match || match.index === undefined) return null;

		// Brace-scan to extract the JSON object robustly, handling nested braces
		const text = html.slice(match.index + match[0].indexOf("{"));
		let depth = 0;
		let inString = false;
		let escaped = false;
		let end = -1;

		for (let i = 0; i < text.length; i++) {
			const ch = text[i];
			if (escaped) {
				escaped = false;
				continue;
			}
			if (ch === "\\") {
				escaped = true;
				continue;
			}
			if (ch === '"') {
				inString = !inString;
				continue;
			}
			if (inString) continue;
			if (ch === "{") {
				depth++;
			} else if (ch === "}") {
				depth--;
				if (depth === 0) {
					end = i;
					break;
				}
			}
		}

		if (end === -1) return null;

		try {
			return JSON.parse(text.slice(0, end + 1));
		} catch {
			return null;
		}
	}

	private extractFromContentCache(cache: unknown): ScrapedArticle[] {
		if (!cache || typeof cache !== "object") return [];
		const obj = cache as Record<string, unknown>;

		for (const feedValue of Object.values(obj)) {
			if (!feedValue || typeof feedValue !== "object") continue;
			const feedObj = feedValue as Record<string, unknown>;

			for (const queryValue of Object.values(feedObj)) {
				if (!queryValue || typeof queryValue !== "object") continue;
				const dataWrapper = queryValue as Record<string, unknown>;
				const data = dataWrapper.data as Record<string, unknown> | undefined;
				const elements = data?.content_elements;

				if (Array.isArray(elements) && elements.length > 0) {
					const articles = this.parseArcArticles(elements);
					if (articles.length > 0) return articles;
				}
			}
		}

		return [];
	}

	private parseFromAnchors(html: string): ScrapedArticle[] {
		const articles: ScrapedArticle[] = [];
		const anchorPattern = /<a[^>]*href="(\/opinion\/editorial\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
		let match: RegExpExecArray | null;

		while ((match = anchorPattern.exec(html)) !== null) {
			const url = `${CHOSUN_BASE}${match[1]}`;
			const innerHtml = match[2];
			const title = cleanText(innerHtml).trim();

			if (!title || articles.some((a) => a.url === url)) continue;

			articles.push({
				title: this.cleanTitle(title),
				url,
				// anchor fallback has no preview text — degraded mode, null is acceptable
				summary: null,
				published_at: parseDate(),
				image_url: null,
			});
		}

		return articles;
	}

	private parseGoogleRss(xml: string): ScrapedArticle[] {
		const articles: ScrapedArticle[] = [];

		for (const { title, link, pubDate } of parseRssItems(xml)) {
			if (!title || !link) continue;

			// Only include chosun.com editorial links
			const chosunUrlMatch = link.match(
				/(https?:\/\/www\.chosun\.com\/opinion\/editorial\/[^\s&"<]+)/,
			);
			if (!chosunUrlMatch) {
				// Google News wraps URLs, so only the title tells an editorial from news.
				// 사설 also means "private" and ends words such as 거사설, so require the label.
				if (!title.startsWith("[사설]")) continue;
			}

			const url = chosunUrlMatch ? chosunUrlMatch[1] : link;

			if (articles.some((a) => a.url === url)) continue;

			articles.push({
				// Google News appends the publisher name to every headline
				title: this.cleanTitle(title).replace(/\s+-\s+조선일보$/, ""),
				url,
				// RSS fallback has no preview text — degraded mode, null is acceptable
				summary: null,
				published_at: parseDate(pubDate),
				image_url: null,
			});
		}

		return articles;
	}

	private cleanTitle(title: string): string {
		return title
			.replace(/^\[사설\]\s*/, "")
			.replace(/^\[칼럼\]\s*/, "")
			.trim();
	}
}
