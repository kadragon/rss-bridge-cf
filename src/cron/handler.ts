import {
	applyScrapeResults,
	insertArticles,
	insertUnstoredTitles,
	storedSummaries,
} from "../db/repository";
import { DamoangScraper } from "../scrapers/damoang";
import { getAllScrapers } from "../scrapers/index";
import { fillOpinionPreviews } from "../scrapers/opinion";
import { getPublicScrapers } from "../scrapers/public";
import type { NewspaperScraper, ScrapedArticle } from "../scrapers/types";

interface CollectionResult {
	newspaper: string;
	inserted: number;
	removed: number;
	restored: number;
	error?: string;
}

async function collectNewspaper(db: D1Database, scraper: NewspaperScraper) {
	let articles: ScrapedArticle[];
	try {
		articles = await scraper.scrape();
	} catch (error) {
		if (!scraper.scrapeFallback) throw error;
		console.warn(`[CRON] Using the fallback listing for ${scraper.name}`, error);
		articles = await scraper.scrapeFallback();
		const inserted = await insertUnstoredTitles(db, scraper.name, articles);
		return { inserted, removed: 0, restored: 0, hasListings: articles.length > 0 };
	}
	const missing = articles.filter((article) => !article.summary);
	if (missing.length) {
		try {
			const stored = await storedSummaries(
				db,
				scraper.name,
				missing.map((item) => item.url),
			);
			await fillOpinionPreviews(scraper.origin, missing, stored);
		} catch (error) {
			console.warn(`[CRON] Skipping previews for ${scraper.name}`, error);
		}
	}
	const counts = await applyScrapeResults(db, scraper.name, articles, scraper.incomplete ?? false);
	return { ...counts, hasListings: articles.length > 0 };
}

async function insertOnly(db: D1Database, newspaper: string, articles: ScrapedArticle[]) {
	const inserted = await insertArticles(db, newspaper, articles);
	return { inserted, removed: 0, restored: 0, hasListings: articles.length > 0 };
}

async function collectDamoang(db: D1Database, scraper: DamoangScraper) {
	const { articles, fetchDetails } = await scraper.scrape();
	if (fetchDetails) {
		const stored = await storedSummaries(
			db,
			scraper.name,
			articles.map((item) => item.url),
		);
		await scraper.fetchContent(articles, stored);
	}
	return insertOnly(db, scraper.name, articles);
}

function collectionJobs(db: D1Database) {
	const damoang = new DamoangScraper();
	return [
		...getAllScrapers().map((scraper) => ({
			name: scraper.name,
			run: () => collectNewspaper(db, scraper),
		})),
		{ name: damoang.name, run: () => collectDamoang(db, damoang) },
		...getPublicScrapers().map((scraper) => ({
			name: scraper.name,
			run: async () => insertOnly(db, scraper.name, await scraper.scrape()),
		})),
	];
}

export async function handleCron(db: D1Database) {
	const jobs = collectionJobs(db);
	const settled = await Promise.allSettled(jobs.map((job) => job.run()));
	const results: CollectionResult[] = [];
	let totalInserted = 0;

	for (const [index, result] of settled.entries()) {
		const newspaper = jobs[index].name;
		if (result.status === "fulfilled") {
			const { inserted, removed, restored } = result.value;
			totalInserted += inserted;
			results.push({ newspaper, inserted, removed, restored });
			console.log(
				`[CRON] ${newspaper}: ${inserted} inserted, ${removed} removed, ${restored} restored`,
			);
		} else {
			const message =
				result.reason instanceof Error ? result.reason.message : String(result.reason);
			results.push({ newspaper, inserted: 0, removed: 0, restored: 0, error: message });
			console.error(`[CRON] ${newspaper}: error - ${message}`);
		}
	}

	console.log(`[CRON] Total inserted: ${totalInserted}`);
	if (settled.every((result) => result.status === "rejected")) {
		throw new Error("All collection jobs failed");
	}
	if (!settled.some((result) => result.status === "fulfilled" && result.value.hasListings)) {
		throw new Error("No usable listings from any collection job");
	}
	return { results, totalInserted };
}
