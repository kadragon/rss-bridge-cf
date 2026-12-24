import { newspaperSources } from "../feeds";
import { cleanText, fetchWithRetry, parseDate } from "./base";
import { toPlainSummary } from "./opinion";
import type { NewspaperScraper, ScrapedArticle } from "./types";

interface NextDataArticle {
	id?: number;
	title?: string;
	subtitle?: string;
	prologue?: string;
	published_at?: string;
	createDate?: string;
	thumbnail?: string;
	article_url?: string;
	url?: string;
}

export class HaniScraper implements NewspaperScraper {
	readonly name = newspaperSources.hani;
	readonly origin = "https://www.hani.co.kr";
	private readonly url = "https://www.hani.co.kr/arti/opinion/editorial";

	async scrape(): Promise<ScrapedArticle[]> {
		const response = await fetchWithRetry(this.url);
		const html = await response.text();
		return this.parse(html);
	}

	parse(html: string): ScrapedArticle[] {
		const fromNextData = this.parseNextData(html);
		if (fromNextData.length > 0) {
			return fromNextData;
		}

		return this.parseFromAnchors(html);
	}

	private parseNextData(html: string): ScrapedArticle[] {
		const articles: ScrapedArticle[] = [];

		const scriptMatch = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
		if (!scriptMatch) return articles;

		try {
			const data = JSON.parse(scriptMatch[1]);
			const items = this.findArticleList(data);

			for (const item of items) {
				const article = this.mapNextDataArticle(item);
				if (article) {
					articles.push(article);
				}
			}
		} catch {
			return articles;
		}

		return articles;
	}

	private findArticleList(obj: unknown): NextDataArticle[] {
		if (!obj || typeof obj !== "object") return [];

		const record = obj as Record<string, unknown>;

		// Direct path: props.pageProps.listData.articleList
		const props = record.props as Record<string, unknown> | undefined;
		const pageProps = props?.pageProps as Record<string, unknown> | undefined;
		const listData = pageProps?.listData as Record<string, unknown> | undefined;
		if (Array.isArray(listData?.articleList)) {
			return listData.articleList as NextDataArticle[];
		}

		// Check articleList at current level
		if (Array.isArray(record.articleList)) {
			return record.articleList as NextDataArticle[];
		}

		// Fallback: generic array search
		if (Array.isArray(obj)) {
			if (
				obj.length > 0 &&
				typeof obj[0] === "object" &&
				obj[0] !== null &&
				("title" in obj[0] || "article_url" in obj[0])
			) {
				return obj as NextDataArticle[];
			}
			for (const item of obj) {
				const result = this.findArticleList(item);
				if (result.length > 0) return result;
			}
			return [];
		}

		// Recurse into nested objects
		for (const value of Object.values(record)) {
			const result = this.findArticleList(value);
			if (result.length > 0) return result;
		}

		return [];
	}

	private mapNextDataArticle(item: NextDataArticle): ScrapedArticle | null {
		const title = item.title ? cleanText(item.title).trim() : null;
		if (!title) return null;

		const rawUrl = item.url ?? item.article_url;
		let url: string;
		if (rawUrl) {
			url = rawUrl.startsWith("http") ? rawUrl : `${this.origin}${rawUrl}`;
		} else if (item.id) {
			url = `${this.origin}/arti/opinion/editorial/${item.id}.html`;
		} else {
			return null;
		}

		const subtitle = item.subtitle ? cleanText(item.subtitle) : "";
		const summary = subtitle || toPlainSummary(item.prologue);

		const dateStr = item.createDate ?? item.published_at;

		const imageUrl = item.thumbnail ?? null;

		return {
			newspaper: this.name,
			title,
			url,
			summary,
			published_at: parseDate(dateStr),
			image_url: imageUrl,
		};
	}

	private parseFromAnchors(html: string): ScrapedArticle[] {
		const anchors: { url: string; title: string; listItem: string }[] = [];
		const anchorPattern =
			/<a[^>]*href="(\/arti\/opinion\/editorial\/\d+\.html)"[^>]*>([\s\S]*?)<\/a>/gi;
		let match: RegExpExecArray | null;

		while ((match = anchorPattern.exec(html)) !== null) {
			const url = `${this.origin}${match[1]}`;
			const linkHtml = match[2];
			// A card link also wraps the prologue
			const titleMatch = linkHtml.match(
				/<(\w+)[^>]*\sclass="[^"]*(?<!sub)title[^"]*"[^>]*>([\s\S]*?)<\/\1>/i,
			);
			const title = cleanText(titleMatch?.[2] ?? "") || cleanText(linkHtml);

			if (title) {
				anchors.push({ url, title, listItem: this.enclosingListItem(html, match.index) });
			}
		}

		const articles: ScrapedArticle[] = [];
		// An article can also be linked outside the list, where it has no metadata
		for (const { url, title, listItem } of [
			...anchors.filter((anchor) => anchor.listItem),
			...anchors.filter((anchor) => !anchor.listItem),
		]) {
			if (articles.some((a) => a.url === url)) continue;
			const context = this.extractContext(listItem);

			articles.push({
				newspaper: this.name,
				title,
				url,
				summary: context.summary,
				published_at: context.publishedAt,
				image_url: context.imageUrl,
			});
		}

		return articles;
	}

	/** Returns the `<li>` around a position, or an empty string outside a list. */
	private enclosingListItem(html: string, position: number): string {
		const tag = [...html.slice(0, position).matchAll(/<(\/?)li[\s>]/gi)].at(-1);
		if (!tag || tag[1]) return "";
		const length = html.slice(position).search(/<\/?li[\s>]/i);
		return html.slice(tag.index, length < 0 ? undefined : position + length);
	}

	private extractContext(listItem: string): {
		summary: string | null;
		publishedAt: string;
		imageUrl: string | null;
	} {
		const summaryMatch = listItem.match(
			/<(p|span|div)\s[^>]*class="[^"]*(?:prologue|desc|summary|sub(?!info)|lead|excerpt)[^"]*"[^>]*>([\s\S]*?)<\/\1>/,
		);
		const summary = toPlainSummary(summaryMatch?.[2]);

		const dateMatch = listItem.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})[\s]*(\d{1,2}:\d{2})?/);
		const publishedAt = parseDate(
			dateMatch
				? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}T${dateMatch[4] ?? "00:00"}:00`
				: undefined,
		);

		const imgMatch = listItem.match(/<img[^>]*src="([^"]+)"/);
		const imageUrl = imgMatch ? imgMatch[1] : null;

		return { summary, publishedAt, imageUrl };
	}
}
