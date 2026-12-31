import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { handleCron } from "../../src/cron/handler";
import {
	applyScrapeResults,
	getAllArticlesForFeed,
	insertArticles,
	insertUnstoredTitles,
	storedSummaries,
} from "../../src/db/repository";
import { feedSources } from "../../src/feeds";
import { toKstIso } from "../../src/scrapers/base";
import { ChosunScraper } from "../../src/scrapers/chosun";
import { DamoangScraper } from "../../src/scrapers/damoang";
import { HaniScraper } from "../../src/scrapers/hani";
import * as scrapers from "../../src/scrapers/index";
import * as publicSources from "../../src/scrapers/public";
import type { ScrapedArticle } from "../../src/scrapers/types";

const HOUR = 3_600_000;
const name = "한겨레";

function article(id: string, ageHours = 1, newspaper = name): ScrapedArticle {
	return {
		title: id,
		url: `https://example.org/${newspaper}/${id}`,
		summary: null,
		published_at: toKstIso(new Date(Date.now() - ageHours * HOUR)),
	};
}

describe("Scrape reconciliation", () => {
	let platform: Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;
	let db: D1Database;

	async function removedTitles() {
		const { results } = await db
			.prepare("SELECT title FROM articles WHERE removed_at IS NOT NULL ORDER BY title")
			.all<{ title: string }>();
		return results.map((row) => row.title);
	}

	beforeAll(async () => {
		platform = await getPlatformProxy<{ DB: D1Database }>({ persist: false });
		db = platform.env.DB;
		for (const file of readdirSync("migrations").sort()) {
			for (const sql of readFileSync(`migrations/${file}`, "utf8").split(";")) {
				if (sql.trim()) await db.prepare(sql).run();
			}
		}
	});

	afterAll(() => platform.dispose());

	beforeEach(async () => {
		await db.prepare("DELETE FROM articles").run();
	});

	it.each([new ChosunScraper(), new HaniScraper()])(
		"keeps recent $name stories when a malformed row makes the listing incomplete",
		async (scraper) => {
			const kept = article("still listed", 1, scraper.name);
			await insertArticles(db, scraper.name, [kept]);
			const story = {
				headlines: { basic: "[사설] New" },
				canonical_url: " ",
				website_url: "/opinion/editorial/a/",
				description: { basic: "Preview" },
			};
			const articleList = [
				null,
				{ title: "New", url: "/arti/opinion/editorial/1.html", prologue: "Preview" },
			];
			const data = { props: { pageProps: { listData: { articleList } } } };
			vi.stubGlobal(
				"fetch",
				vi.fn(async (url: string) => {
					if (url.includes("/pf/api/")) return Response.json({ content_elements: [story, null] });
					if (url.startsWith("https://www.hani.co.kr/"))
						return new Response(`<script id="__NEXT_DATA__">${JSON.stringify(data)}</script>`);
					return new Response("");
				}),
			);
			vi.spyOn(scrapers, "getAllScrapers").mockReturnValue([scraper]);
			vi.spyOn(publicSources, "getPublicScrapers").mockReturnValue([]);
			vi.spyOn(DamoangScraper.prototype, "scrape").mockResolvedValue({
				articles: [],
				fetchDetails: false,
			});
			try {
				await handleCron(db);
				expect(await removedTitles()).toEqual([]);
				expect((await getAllArticlesForFeed(db, 50)).map((row) => row.title)).toEqual([
					"New",
					kept.title,
				]);
			} finally {
				vi.restoreAllMocks();
				vi.unstubAllGlobals();
			}
		},
	);

	it("marks only recent articles of the same newspaper that left the listing", async () => {
		const kept = article("kept");
		await applyScrapeResults(db, name, [kept, article("gone", 23), article("aged", 25)]);
		await applyScrapeResults(db, "경향신문", [article("other", 1, "경향신문")]);

		const result = await applyScrapeResults(db, name, [kept]);

		expect(result).toEqual({ inserted: 0, removed: 1, restored: 0 });
		expect(await removedTitles()).toEqual(["gone"]);
	});

	it("restores an article that returns to the listing", async () => {
		const kept = article("kept");
		const back = article("back");
		await applyScrapeResults(db, name, [kept, back]);
		await applyScrapeResults(db, name, [kept]);

		const result = await applyScrapeResults(db, name, [kept, back]);

		expect(result).toEqual({ inserted: 0, removed: 0, restored: 1 });
		expect(await removedTitles()).toEqual([]);
	});

	it("keeps stored articles when the listing is empty", async () => {
		await applyScrapeResults(db, name, [article("kept")]);

		const result = await applyScrapeResults(db, name, []);

		expect(result).toEqual({ inserted: 0, removed: 0, restored: 0 });
		expect(await removedTitles()).toEqual([]);
	});

	it("counts new rows but not filled summaries as inserted", async () => {
		const known = article("known");
		const fresh = article("fresh");
		expect(await insertArticles(db, name, [known])).toBe(1);

		const listing = [{ ...known, summary: "요약" }, fresh, fresh];

		expect(await insertArticles(db, name, listing)).toBe(1);
		expect(await storedSummaries(db, name, [known.url, fresh.url])).toEqual(
			new Map([
				[known.url, true],
				[fresh.url, false],
			]),
		);
	});

	it("repairs a newspaper summary stored as an empty string", async () => {
		const empty = { ...article("empty"), summary: "" };
		await insertArticles(db, name, [empty]);
		expect(await storedSummaries(db, name, [empty.url])).toEqual(new Map([[empty.url, false]]));

		await insertArticles(db, name, [{ ...empty, summary: "요약" }]);
		await insertArticles(db, name, [{ ...empty, summary: "다른 요약" }]);

		const row = await db.prepare("SELECT summary FROM articles").first<{ summary: string }>();
		expect(row?.summary).toBe("요약");
	});

	it("stores no image for new rows and keeps the image of existing rows", async () => {
		const old = article("old");
		await insertArticles(db, name, [old, article("new")]);
		const image = "https://img.example.org/old.jpg";
		await db.prepare("UPDATE articles SET image_url = ? WHERE url = ?").bind(image, old.url).run();

		await insertArticles(db, name, [{ ...old, summary: "요약" }]);

		const { results } = await db
			.prepare("SELECT title, summary, image_url FROM articles ORDER BY title DESC")
			.all();
		expect(results).toEqual([
			{ title: "old", summary: "요약", image_url: image },
			{ title: "new", summary: null, image_url: null },
		]);
	});

	it("keeps the empty text of an image-only Damoang post as fetched", async () => {
		const post = article("image", 1, feedSources.damoang);
		await insertArticles(db, feedSources.damoang, [post]);
		await insertArticles(db, feedSources.damoang, [{ ...post, summary: "" }]);

		expect(await storedSummaries(db, feedSources.damoang, [post.url])).toEqual(
			new Map([[post.url, true]]),
		);
	});

	it("reconciles a listing above the D1 bound-parameter limit", async () => {
		const listing = Array.from({ length: 120 }, (_, index) => article(`listed-${index}`));
		const back = listing[119];
		await applyScrapeResults(db, name, [back, article("gone")]);
		await applyScrapeResults(db, name, [article("gone")]);
		expect(await removedTitles()).toEqual([back.title]);

		const result = await applyScrapeResults(db, name, listing);

		expect(result).toEqual({ inserted: 119, removed: 1, restored: 1 });
		expect(await removedTitles()).toEqual(["gone"]);
	});

	it.each([
		["경제성장률 15% 전망", 1],
		["경제성장률 1.5 전망", 1],
		["경제성장률  1.5%\u00a0전망", 0],
		["경제성장률 1.5% 전망".normalize("NFD"), 0],
	])("compares fallback title %j by its symbols", async (title, inserted) => {
		await applyScrapeResults(db, name, [{ ...article("stored"), title: "경제성장률 1.5% 전망" }]);

		expect(await insertUnstoredTitles(db, name, [{ ...article("wrapped"), title }])).toBe(inserted);
	});

	it("matches fallback titles whose curly quotes became straight", async () => {
		await applyScrapeResults(db, name, [
			{ ...article("stored"), title: "“계엄 반대” 성명, ‘판박이’" },
		]);

		const wrapped = { ...article("wrapped"), title: "\"계엄 반대\" 성명, '판박이'" };
		expect(await insertUnstoredTitles(db, name, [wrapped])).toBe(0);
	});

	it("matches fallback titles stored with the newspaper suffix", async () => {
		await applyScrapeResults(db, name, [{ ...article("stored"), title: `교육 개혁 - ${name}` }]);

		const wrapped = { ...article("wrapped"), title: "교육 개혁" };
		expect(await insertUnstoredTitles(db, name, [wrapped])).toBe(0);
	});

	it("deduplicates concurrent fallback titles only within the same newspaper", async () => {
		const story = article("headline");
		const counts = await Promise.all([
			insertUnstoredTitles(db, name, [story]),
			insertUnstoredTitles(db, name, [{ ...story, url: article("alternate").url }]),
			insertUnstoredTitles(db, "경향신문", [article(story.title, 1, "경향신문")]),
		]);

		expect(counts.slice(0, 2).sort()).toEqual([0, 1]);
		expect(counts[2]).toBe(1);
		const rows = await getAllArticlesForFeed(db, 50);
		expect(rows.map((row) => row.newspaper).sort()).toEqual(["경향신문", name]);
	});

	it("stores a shared fallback title once across concurrent listings and keeps both unique titles", async () => {
		const counts = await Promise.all([
			insertUnstoredTitles(db, name, [
				{ ...article("first"), title: "“교육” 개혁" },
				article("one"),
			]),
			insertUnstoredTitles(db, name, [
				{ ...article("second"), title: '"교육"  개혁'.normalize("NFD") },
				article("two"),
			]),
		]);

		expect(counts.sort()).toEqual([1, 2]);
		const rows = await getAllArticlesForFeed(db, 50);
		expect(rows).toHaveLength(3);
		expect(rows.map((row) => row.title)).toEqual(expect.arrayContaining(["one", "two"]));
	});

	it("adds only unstored titles from a fallback listing and keeps stored articles", async () => {
		const stored = { ...article("stored"), title: "“계엄 반대” 성명, 왜" };
		const removed = article("removed");
		await applyScrapeResults(db, name, [stored, removed]);
		await applyScrapeResults(db, name, [stored]);
		await applyScrapeResults(db, "경향신문", [article("fresh", 1, "경향신문")]);

		const inserted = await insertUnstoredTitles(db, name, [
			{ ...article("wrapped-1"), title: '"계엄 반대" 성명, 왜' },
			{ ...article("wrapped-2"), title: "removed" },
			{ ...article("wrapped-3"), title: "fresh" },
			{ ...article("wrapped-4"), title: "fresh" },
		]);

		expect(inserted).toBe(1);
		const { results } = await db
			.prepare("SELECT url FROM articles WHERE newspaper = ? AND removed_at IS NULL ORDER BY url")
			.bind(name)
			.all<{ url: string }>();
		expect(results.map((row) => row.url)).toEqual([stored.url, article("wrapped-3").url]);
		expect(await removedTitles()).toEqual(["removed"]);
	});

	it("drops fallback copies of any age once the publisher listing has the title", async () => {
		const google = (id: string, title: string, newspaper = name) => ({
			...article(id, 72, newspaper),
			title,
			url: `https://news.google.com/rss/articles/${newspaper}-${id}`,
		});
		await insertUnstoredTitles(db, name, [
			google("copy", '"계엄 반대" 성명, 왜'),
			google("suffixed", `교육 개혁 - ${name}`),
			google("only", "구글에만 있는 사설"),
		]);
		await insertUnstoredTitles(db, "경향신문", [google("other", "교육 개혁", "경향신문")]);
		const listing = [
			{ ...article("publisher-1", 72), title: "“계엄 반대” 성명, 왜" },
			{ ...article("publisher-2", 72), title: "교육 개혁" },
		];

		expect(await applyScrapeResults(db, name, [])).toEqual({
			inserted: 0,
			removed: 0,
			restored: 0,
		});
		expect(await applyScrapeResults(db, name, listing)).toEqual({
			inserted: 2,
			removed: 2,
			restored: 0,
		});

		expect(await removedTitles()).toEqual(['"계엄 반대" 성명, 왜', `교육 개혁 - ${name}`]);
		expect(await applyScrapeResults(db, name, listing)).toEqual({
			inserted: 0,
			removed: 0,
			restored: 0,
		});
	});

	it.each([true, false])(
		"prefers the canonical headline with website-only duplicate first=%s",
		async (first) => {
			const scraper = new ChosunScraper();
			const path = "/opinion/editorial/a/";
			const current = { headlines: { basic: "[사설] Current" }, canonical_url: path };
			const stale = {
				headlines: { basic: "[사설] Previous" },
				canonical_url: " ",
				website_url: path,
				description: { basic: "Preview" },
			};
			const listing = scraper.parseApi({
				content_elements: first ? [stale, current] : [current, stale],
			});
			await applyScrapeResults(db, scraper.name, listing);
			expect(await getAllArticlesForFeed(db, 50, "chosun")).toMatchObject([
				{ title: "Current", summary: "Preview" },
			]);
		},
	);

	it("removes old Google copies matching a suffixed headline before a correction", async () => {
		const paper = feedSources.chosun;
		const story = { ...article("story", 48, paper), title: "Original - 조선일보" };
		const copy = {
			...story,
			url: "https://news.google.com/rss/articles/archive",
			title: "Original",
		};
		await insertArticles(db, paper, [story, copy]);
		await applyScrapeResults(db, paper, [{ ...story, title: "Corrected" }]);
		expect(await removedTitles()).toEqual([copy.title]);
	});

	it("uses the same 24-hour removal window for legacy UTC and KST rows", async () => {
		const utc = { ...article("utc"), published_at: new Date(Date.now() - 23 * HOUR).toISOString() };
		const kept = article("kept");
		await applyScrapeResults(db, name, [utc, article("kst", 23), kept]);
		await applyScrapeResults(db, name, [kept]);
		expect(await removedTitles()).toEqual(["kst", "utc"]);
	});

	it("matches fallback headlines after a publisher corrects an existing story", async () => {
		const paper = feedSources.chosun;
		const original = { ...article("original", 48, paper), summary: "Preview" };
		const corrected = { ...original, title: "Corrected headline", summary: null };
		const wrapped = { ...corrected, url: "https://news.google.com/rss/articles/corrected" };
		await applyScrapeResults(db, paper, [original]);
		expect(await applyScrapeResults(db, paper, [corrected])).toMatchObject({ inserted: 0 });

		// A stale fallback with a direct publisher link must not undo the correction.
		await insertUnstoredTitles(db, paper, [original]);
		expect(await insertUnstoredTitles(db, paper, [wrapped])).toBe(0);
		expect(await getAllArticlesForFeed(db, 50, "chosun")).toMatchObject([
			{ url: original.url, title: corrected.title, summary: original.summary },
		]);
	});

	it("uses publication instants and newest IDs for the newspaper feed limit", async () => {
		const kst = { ...article("older"), published_at: "2026-03-15T00:30:00+09:00" };
		// Before #75, missing dates could be stored as UTC timestamps.
		const utc = { ...article("newer"), published_at: "2026-03-14T16:00:00.000Z" };
		const tied = { ...article("latest"), published_at: "2026-03-15T01:00:00+09:00" };
		await insertArticles(db, name, [kst, utc, tied]);

		expect((await getAllArticlesForFeed(db, 2)).map((row) => row.title)).toEqual([
			tied.title,
			utc.title,
		]);
	});

	it("records the collection time in KST on insert", async () => {
		const before = toKstIso(new Date());
		await insertArticles(db, name, [article("fresh")]);
		const time = await db.prepare("SELECT scraped_at FROM articles").first<string>("scraped_at");
		expect(time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
		expect(time && time >= before && time <= toKstIso(new Date())).toBe(true);
	});

	it("matches stale Google links after successive Chosun corrections", async () => {
		const paper = feedSources.chosun;
		const original = article("original", 48, paper);
		const revised = { ...original, title: "Revision" };
		const current = { ...original, title: "Current" };
		for (const story of [original, revised, current]) {
			await applyScrapeResults(db, paper, [story]);
		}

		const wrappers = [original, revised].map((story, index) => ({
			...story,
			url: `https://news.google.com/rss/articles/stale-${index}`,
		}));
		expect(await insertUnstoredTitles(db, paper, wrappers)).toBe(0);
	});

	it("removes an older Google copy when the publisher returns with a corrected title", async () => {
		const paper = feedSources.chosun;
		const original = article("original", 48, paper);
		const copy = { ...original, url: "https://news.google.com/rss/articles/stale" };
		await insertArticles(db, paper, [original, copy]);

		const corrected = { ...original, title: "Current" };
		expect(await applyScrapeResults(db, paper, [corrected])).toEqual({
			inserted: 0,
			removed: 1,
			restored: 0,
		});
		expect(await removedTitles()).toEqual([original.title]);
	});

	it("reads visible articles for each feed, newest first and within the limit", async () => {
		const khan = "경향신문";
		const { damoang } = feedSources;
		const gone = article("gone", 1);
		const kept = article("kept", 4);
		await applyScrapeResults(db, name, [gone, kept]);
		await applyScrapeResults(db, name, [kept]);
		await insertArticles(db, khan, [article("old", 5, khan), article("new", 3, khan)]);
		await insertArticles(db, damoang, [article("post", 2, damoang)]);
		const titles = async (limit: number, source?: "all" | "khan" | "damoang") =>
			(await getAllArticlesForFeed(db, limit, source)).map((row) => row.title);

		expect(await titles(50, "all")).toEqual(["post", "new", "kept", "old"]);
		expect(await titles(2, "all")).toEqual(["post", "new"]);
		expect(await titles(50, "khan")).toEqual(["new", "old"]);
		expect(await titles(1, "khan")).toEqual(["new"]);
		expect(await titles(50, "damoang")).toEqual(["post"]);
		expect(await titles(50)).toEqual(["new", "kept", "old"]);
		expect(await titles(1)).toEqual(["new"]);
	});
});
