import { feedSources } from "../feeds";
import {
	parseContentFromResponse,
	parseDamoangRss,
	parsePostsFromResponse,
} from "../parsers/damoang";
import { selectPendingSummaries } from "./base";
import type { ScrapedArticle } from "./types";

const BASE_URL = "https://damoang.net";
const FETCH_TIMEOUT_MS = 10_000;
const CONTENT_FETCH_CONCURRENCY = 3;
const MAX_DETAILS_PER_RUN = 12;

async function readPage(url: string): Promise<string> {
	const response = await fetch(url, {
		headers: { "User-Agent": "damoang-rss-publisher" },
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	});
	if (!response.ok) {
		await response.body?.cancel();
		throw new Error(`HTTP ${response.status}`);
	}
	return response.text();
}

export class DamoangScraper {
	readonly name = feedSources.damoang;

	async scrape() {
		try {
			const articles = parsePostsFromResponse(await readPage(`${BASE_URL}/new/__data.json`));
			if (articles.length) return { articles, fetchDetails: true };
			console.warn("[Damoang] No usable posts in JSON");
		} catch (error) {
			console.warn("[Damoang] List unavailable", error);
		}

		const articles = parseDamoangRss(await readPage(`${BASE_URL}/rss/new`));
		if (!articles.length) throw new Error("Damoang News unavailable");
		return { articles, fetchDetails: false };
	}

	async fetchContent(articles: ScrapedArticle[], stored: Map<string, boolean>): Promise<void> {
		const pending = selectPendingSummaries(articles, stored, {
			limit: MAX_DETAILS_PER_RUN,
			hourlyStep: MAX_DETAILS_PER_RUN,
		});
		let next = 0;
		async function worker() {
			while (next < pending.length) {
				const post = pending[next++];
				try {
					const text = await readPage(`${post.url}/__data.json`);
					post.summary = parseContentFromResponse(text);
				} catch (error) {
					console.warn(`[Damoang] Detail unavailable for ${post.url}`, error);
				}
			}
		}
		await Promise.all(
			Array.from({ length: Math.min(CONTENT_FETCH_CONCURRENCY, pending.length) }, worker),
		);
	}
}
