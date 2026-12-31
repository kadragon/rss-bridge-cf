import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleCron } from "../../src/cron/handler";
import {
	applyScrapeResults,
	insertArticles,
	insertUnstoredTitles,
	storedSummaries,
} from "../../src/db/repository";
import worker from "../../src/index";
import { DamoangScraper } from "../../src/scrapers/damoang";
import { getAllScrapers } from "../../src/scrapers/index";
import { getPublicScrapers } from "../../src/scrapers/public";

vi.mock("../../src/scrapers/index", () => ({ getAllScrapers: vi.fn() }));
vi.mock("../../src/scrapers/public", () => ({ getPublicScrapers: vi.fn() }));
vi.mock("../../src/db/repository", () => ({
	applyScrapeResults: vi.fn().mockResolvedValue({ inserted: 2, removed: 0, restored: 0 }),
	insertArticles: vi.fn(async (_db, _name, rows) => rows.length),
	insertUnstoredTitles: vi.fn().mockResolvedValue(3),
	storedSummaries: vi.fn().mockResolvedValue(new Map()),
}));

describe("Hourly feed collection", () => {
	const db = {} as D1Database;
	const listedArticle = {
		title: "Report",
		url: "https://example.org/report",
		summary: "Summary",
		published_at: "2026-12-12T01:30:00+09:00",
	};

	beforeEach(() => {
		vi.mocked(getPublicScrapers).mockReturnValue([]);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		vi.clearAllMocks();
	});

	it("fills only missing D1 bodies before saving the list", async () => {
		vi.mocked(getAllScrapers).mockReturnValue([]);
		const articles = [1, 2].map((id) => ({
			title: "Post",
			url: `https://damoang.net/new/${id}`,
			summary: null,
			published_at: "2026-12-12T01:30:00+09:00",
		}));
		vi.spyOn(DamoangScraper.prototype, "scrape").mockResolvedValue({
			articles,
			fetchDetails: true,
		});
		vi.mocked(storedSummaries).mockResolvedValueOnce(new Map([[articles[0].url, true]]));
		const fetch = vi
			.fn()
			.mockResolvedValue(
				new Response(JSON.stringify({ data: [{ transformedPostContent: 1 }, "<p>Content</p>"] })),
			);
		vi.stubGlobal("fetch", fetch);
		let savedSummaries: (string | null)[] = [];
		vi.mocked(insertArticles).mockImplementationOnce(async (_db, _name, rows) => {
			savedSummaries = rows.map((row) => row.summary);
			return 1;
		});
		await handleCron(db);
		expect(fetch).toHaveBeenCalledExactlyOnceWith(
			"https://damoang.net/new/2/__data.json",
			expect.anything(),
		);
		expect(savedSummaries).toEqual([null, "Content"]);
		expect(insertArticles).toHaveBeenCalledExactlyOnceWith(db, "다모앙 뉴스", [
			expect.objectContaining({ summary: null }),
			expect.objectContaining({ summary: "Content" }),
		]);
	});

	it("fills missing previews within the publisher budget without losing failed items", async () => {
		const name = "중앙일보";
		const articles = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({
			title: "Title",
			url: `https://www.joongang.co.kr/article/${id}`,
			summary: id === 1 ? "From list" : null,
			published_at: "2026-12-12T01:30:00+09:00",
		}));
		articles[2].url = "https://www.joongang.co.kr.example.org/article/3";
		vi.mocked(getAllScrapers).mockReturnValue([
			{ name, origin: "https://www.joongang.co.kr", scrape: async () => articles },
		]);
		vi.spyOn(DamoangScraper.prototype, "scrape").mockResolvedValue({
			articles: [],
			fetchDetails: false,
		});
		vi.mocked(storedSummaries).mockResolvedValueOnce(
			new Map([
				[articles[1].url, true],
				[articles[3].url, false],
			]),
		);
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(
					'<meta name="description" content="&ldquo;영화 &lt;기생충&gt;&rdquo; &amp; 다음 문장&hellip;">',
				),
			)
			.mockRejectedValueOnce(new Error("timeout"))
			.mockResolvedValueOnce(new Response("<meta content='짧은 글' property='og:description'>"));
		vi.stubGlobal("fetch", fetch);
		let savedSummaries: (string | null)[] = [];
		vi.mocked(applyScrapeResults).mockImplementationOnce(async (_db, _name, rows) => {
			savedSummaries = rows.map((row) => row.summary);
			return { inserted: 2, removed: 0, restored: 0 };
		});
		await handleCron(db);
		expect(storedSummaries).toHaveBeenCalledWith(
			db,
			name,
			articles.slice(1).map((item) => item.url),
		);
		expect(fetch.mock.calls.map(([url]) => url)).toEqual(
			articles.slice(4, 7).map((item) => item.url),
		);
		expect(fetch).toHaveBeenCalledWith(
			articles[4].url,
			expect.objectContaining({ redirect: "manual" }),
		);
		expect(savedSummaries).toEqual([
			"From list",
			null,
			null,
			null,
			"“영화 <기생충>” & 다음 문장…",
			null,
			"짧은 글",
			null,
		]);
		expect(applyScrapeResults).toHaveBeenCalledWith(db, name, articles, false);
	});

	it("fetches fresh previews first and rotates retries one position per hour", async () => {
		const name = "중앙일보";
		const articles = [1, 2, 3, 4, 5, 6, 7].map((id) => ({
			title: "Title",
			url: `https://www.joongang.co.kr/article/${id}`,
			summary: null,
			published_at: "2026-12-12T01:30:00+09:00",
		}));
		articles[5].url = "https://example.org/article/6";
		vi.mocked(getAllScrapers).mockReturnValue([
			{ name, origin: "https://www.joongang.co.kr", scrape: async () => articles },
		]);
		vi.spyOn(DamoangScraper.prototype, "scrape").mockResolvedValue({
			articles: [],
			fetchDetails: false,
		});
		const stored = new Map(articles.slice(0, 4).map((item) => [item.url, false]));
		stored.set(articles[4].url, true);
		vi.mocked(storedSummaries).mockResolvedValueOnce(stored);
		vi.spyOn(Date, "now").mockReturnValue(7 * 3_600_000);
		const fetch = vi.fn(async (_url: string) => new Response(""));
		vi.stubGlobal("fetch", fetch);

		await handleCron(db);
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([
			articles[6].url,
			articles[3].url,
			articles[0].url,
		]);
	});

	it("reconciles newspapers but skips Damoang when summary lookups fail", async () => {
		const article = {
			title: "Title",
			url: "https://www.hani.co.kr/arti/opinion/1.html",
			summary: null,
			published_at: "2026-12-12T01:30:00+09:00",
		};
		vi.mocked(getAllScrapers).mockReturnValue([
			{ name: "한겨레", origin: "https://www.hani.co.kr", scrape: async () => [article] },
		]);
		vi.spyOn(DamoangScraper.prototype, "scrape").mockResolvedValue({
			articles: [{ ...article, url: "https://damoang.net/new/1" }],
			fetchDetails: true,
		});
		const error = new Error("lookup failed");
		vi.mocked(storedSummaries).mockRejectedValueOnce(error).mockRejectedValueOnce(error);
		const counts = { inserted: 1, removed: 2, restored: 3 };
		vi.mocked(applyScrapeResults).mockResolvedValueOnce(counts);

		expect(await handleCron(db)).toEqual({
			totalInserted: 1,
			results: [
				{ newspaper: "한겨레", ...counts },
				{ newspaper: "다모앙 뉴스", inserted: 0, removed: 0, restored: 0, error: "lookup failed" },
			],
		});
		expect(storedSummaries).toHaveBeenCalledTimes(2);
		expect(applyScrapeResults).toHaveBeenCalledExactlyOnceWith(db, "한겨레", [article], false);
		expect(insertArticles).not.toHaveBeenCalled();
	});

	it("rejects the scheduled run after logging every failed source", async () => {
		vi.mocked(getAllScrapers).mockReturnValue([
			{
				name: "Paper",
				origin: "https://example.org",
				scrape: vi.fn().mockRejectedValue("offline"),
			},
		]);
		vi.spyOn(DamoangScraper.prototype, "scrape").mockRejectedValue(new Error("timeout"));
		const log = vi.spyOn(console, "error").mockImplementation(() => {});

		await expect(worker.scheduled({} as ScheduledController, { DB: db })).rejects.toThrow(
			"All collection jobs failed",
		);
		expect(log).toHaveBeenCalledWith("[CRON] Paper: error - offline");
		expect(log).toHaveBeenCalledWith("[CRON] 다모앙 뉴스: error - timeout");
	});

	it.each(["empty", "failed"])("rejects empty listings when Damoang is %s", async (status) => {
		vi.mocked(getAllScrapers).mockReturnValue([
			{ name: "Paper", origin: "https://example.org", scrape: async () => [] },
		]);
		vi.mocked(applyScrapeResults).mockResolvedValueOnce({ inserted: 0, removed: 0, restored: 0 });
		const scrape = vi.spyOn(DamoangScraper.prototype, "scrape");
		if (status === "failed") scrape.mockRejectedValue(new Error("offline"));
		else scrape.mockResolvedValue({ articles: [], fetchDetails: false });
		vi.mocked(getPublicScrapers).mockReturnValue([{ name: "Report", scrape: async () => [] }]);
		const log = vi.spyOn(console, "log").mockImplementation(() => {});

		await expect(worker.scheduled({} as ScheduledController, { DB: db })).rejects.toThrow(
			"No usable listings",
		);
		expect(insertArticles).toHaveBeenCalledWith(db, "Report", []);
		expect(log).toHaveBeenCalledWith("[CRON] Total inserted: 0");
	});

	it("completes a scheduled run when the only successful source inserts nothing", async () => {
		vi.mocked(getAllScrapers).mockReturnValue([]);
		vi.spyOn(DamoangScraper.prototype, "scrape").mockRejectedValue(new Error("offline"));
		vi.mocked(getPublicScrapers).mockReturnValue([
			{ name: "Report", scrape: async () => [listedArticle] },
		]);
		vi.mocked(insertArticles).mockResolvedValueOnce(0);

		await expect(worker.scheduled({} as ScheduledController, { DB: db })).resolves.toBeUndefined();
		expect(insertArticles).toHaveBeenCalledExactlyOnceWith(db, "Report", [listedArticle]);
	});

	it("keeps newspaper results when Damoang is unavailable", async () => {
		vi.mocked(getAllScrapers).mockReturnValue([
			{ name: "한겨레", origin: "https://www.hani.co.kr", scrape: async () => [listedArticle] },
		]);
		vi.spyOn(DamoangScraper.prototype, "scrape").mockRejectedValue(new Error("unavailable"));
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const result = await handleCron(db);
		expect(result.totalInserted).toBe(2);
		expect(result.results[1]).toMatchObject({ newspaper: "다모앙 뉴스", error: "unavailable" });
		expect(log).toHaveBeenCalledExactlyOnceWith("[CRON] 다모앙 뉴스: error - unavailable");
		expect(insertArticles).not.toHaveBeenCalled();
	});

	it("stores Damoang without removal checks when a newspaper fails", async () => {
		vi.mocked(getAllScrapers).mockReturnValue([
			{
				name: "한겨레",
				origin: "https://www.hani.co.kr",
				scrape: vi.fn().mockRejectedValue(new Error("timeout")),
			},
		]);
		vi.spyOn(DamoangScraper.prototype, "scrape").mockResolvedValue({
			articles: [listedArticle],
			fetchDetails: false,
		});
		const result = await handleCron(db);
		expect(result.totalInserted).toBe(1);
		expect(result.results[0]).toMatchObject({ newspaper: "한겨레", error: "timeout" });
		expect(applyScrapeResults).not.toHaveBeenCalled();
		expect(insertArticles).toHaveBeenCalledOnce();
		expect(storedSummaries).not.toHaveBeenCalled();
	});

	it("only adds articles when a newspaper falls back to its secondary listing", async () => {
		const article = {
			title: "Title",
			url: "https://news.google.com/rss/articles/A",
			summary: null,
			published_at: "2026-12-12T01:30:00+09:00",
		};
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.mocked(getAllScrapers).mockReturnValue([
			{
				name: "조선일보",
				origin: "https://www.chosun.com",
				scrape: vi.fn().mockRejectedValue(new Error("blocked")),
				scrapeFallback: async () => [article],
			},
		]);
		vi.spyOn(DamoangScraper.prototype, "scrape").mockResolvedValue({
			articles: [],
			fetchDetails: false,
		});
		const { results } = await handleCron(db);
		expect(results[0]).toEqual({
			newspaper: "조선일보",
			inserted: 3,
			removed: 0,
			restored: 0,
		});
		expect(insertUnstoredTitles).toHaveBeenCalledExactlyOnceWith(db, "조선일보", [article]);
		expect(applyScrapeResults).not.toHaveBeenCalled();
	});

	it("stores public sources independently without removal checks or previews", async () => {
		const article = (id: string) => ({
			title: "Report",
			url: `https://example.org/${id}`,
			summary: null,
			published_at: "2026-12-12T01:30:00+09:00",
		});
		const nars = article("nars");
		const scourt = article("scourt");
		vi.mocked(getAllScrapers).mockReturnValue([
			{
				name: "한겨레",
				origin: "https://www.hani.co.kr",
				scrape: vi.fn().mockRejectedValue(new Error("timeout")),
			},
		]);
		vi.mocked(getPublicScrapers).mockReturnValue([
			{ name: "국회입법조사처 정책연구 용역", scrape: async () => [nars] },
			{
				name: "헌법재판소 선고사건",
				scrape: vi.fn().mockRejectedValue(new Error("blocked")),
			},
			{ name: "대법원 주요판결 일반행정", scrape: async () => [scourt] },
		]);
		vi.spyOn(DamoangScraper.prototype, "scrape").mockResolvedValue({
			articles: [article("damoang")],
			fetchDetails: false,
		});
		const fetch = vi.fn();
		vi.stubGlobal("fetch", fetch);
		const result = await handleCron(db);
		expect(result.totalInserted).toBe(3);
		expect(result.results.map((item) => item.error)).toEqual([
			"timeout",
			undefined,
			undefined,
			"blocked",
			undefined,
		]);
		expect(insertArticles).toHaveBeenCalledWith(db, "국회입법조사처 정책연구 용역", [nars]);
		expect(insertArticles).toHaveBeenCalledWith(db, "대법원 주요판결 일반행정", [scourt]);
		expect(applyScrapeResults).not.toHaveBeenCalled();
		expect(storedSummaries).not.toHaveBeenCalled();
		expect(fetch).not.toHaveBeenCalled();
	});
});
