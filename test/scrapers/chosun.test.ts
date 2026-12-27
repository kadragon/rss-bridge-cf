import { afterEach, describe, expect, it, vi } from "vitest";
import { ChosunScraper } from "../../src/scrapers/chosun";

describe("ChosunScraper", () => {
	const scraper = new ChosunScraper();

	describe("parseApi", () => {
		it("parses Arc API response with content_elements", () => {
			const json = {
				content_elements: [
					{
						headlines: { basic: "사설 제목 1" },
						canonical_url: "/opinion/editorial/2026/03/14/abc",
						description: { basic: "요약 내용" },
						first_publish_date: "2026-03-14T00:00:00Z",
						promo_items: { basic: { url: "https://img.chosun.com/test.jpg" } },
					},
					{
						headlines: { basic: "다른 기사" },
						canonical_url: "/economy/article/123",
						description: { basic: "경제 기사" },
						first_publish_date: "2026-03-14T00:00:00Z",
					},
				],
			};

			const articles = scraper.parseApi(json);
			expect(articles).toHaveLength(1);
			expect(articles[0].title).toBe("사설 제목 1");
			expect(articles[0].url).toContain("chosun.com");
			expect(articles[0].summary).toBe("요약 내용");
		});

		it("extracts summary from description.basic (story-feed field)", () => {
			// story-feed API provides description.basic; story-feed-sections (old broken endpoint) did not
			const json = {
				content_elements: [
					{
						headlines: { basic: "엔드포인트 확인 사설" },
						canonical_url: "/opinion/editorial/2026/04/25/TESTID/",
						description: { basic: "엔드포인트 회귀 테스트용 요약문" },
						display_date: "2026-04-25T09:00:00Z",
					},
				],
			};
			const articles = scraper.parseApi(json);
			expect(articles).toHaveLength(1);
			expect(articles[0].summary).toBe("엔드포인트 회귀 테스트용 요약문");
		});

		it("uses the website URL when the canonical field is blank", () => {
			const story = {
				headlines: { basic: "사설 제목" },
				canonical_url: " ",
				website_url: "/opinion/editorial/2026/04/25/ABC/",
			};
			expect(scraper.parseApi({ content_elements: [story] })).toMatchObject([
				{ url: "https://www.chosun.com/opinion/editorial/2026/04/25/ABC/" },
			]);
		});

		it("uses the first available publication time even when earlier fields are blank", () => {
			const story = {
				headlines: { basic: "사설 제목" },
				canonical_url: "/opinion/editorial/1/",
				first_publish_date: "2026-04-24T16:30:00Z",
				display_date: "2026-04-25T00:00:00Z",
				publish_date: "2026-04-25T01:00:00Z",
			};
			const content_elements = [
				story,
				{ ...story, canonical_url: "/opinion/editorial/2/", first_publish_date: "" },
				{
					...story,
					canonical_url: "/opinion/editorial/3/",
					first_publish_date: "",
					display_date: " ",
				},
			];
			expect(scraper.parseApi({ content_elements }).map((article) => article.published_at)).toEqual(
				["2026-04-25T01:30:00+09:00", "2026-04-25T09:00:00+09:00", "2026-04-25T10:00:00+09:00"],
			);
		});

		it("filters out non-editorial opinion urls", () => {
			const json = {
				content_elements: [
					{
						headlines: { basic: "칼럼 기사" },
						canonical_url: "/opinion/column/2026/04/25/abc",
						description: { basic: "칼럼 설명" },
					},
					{
						headlines: { basic: "사설" },
						canonical_url: "/opinion/editorial/2026/04/25/xyz",
						description: { basic: "사설 설명" },
					},
				],
			};
			const articles = scraper.parseApi(json);
			// Only editorial URL should pass
			expect(articles).toHaveLength(1);
			expect(articles[0].url).toContain("/opinion/editorial/");
		});

		it("keeps editorials when the Arc feed includes malformed entries", () => {
			const story = { headlines: { basic: "[사설] 제목" }, canonical_url: "/opinion/editorial/1/" };
			const content_elements = [null, { ...story, canonical_url: 42 }, story];
			expect(scraper.parseApi({ content_elements })).toMatchObject([{ title: "제목" }]);
		});

		it("returns empty array for null input", () => {
			expect(scraper.parseApi(null)).toHaveLength(0);
		});

		it("returns empty array for empty object", () => {
			expect(scraper.parseApi({})).toHaveLength(0);
		});
	});

	describe("parse", () => {
		it("returns empty for HTML without cached story feeds", () => {
			const html = "<html><body>Hello</body></html>";
			const articles = scraper.parse(html);
			expect(articles).toHaveLength(0);
		});

		it("extracts summary from Fusion.contentCache HTML", () => {
			// Minimal but structurally accurate fixture: contentCache is nested as
			// { "story-feed": { "<query-key>": { data: { content_elements: [...] } } } }
			const cacheValue = {
				"story-feed": {
					'{"includeSections":"/opinion/editorial","size":20}': {
						data: {
							content_elements: [
								{
									headlines: { basic: "[사설] 경제 위기 대응" },
									canonical_url: "/opinion/editorial/2026/04/25/ABCDEF/",
									description: {
										basic: "정부가 경제 위기에 대응하기 위한 새로운 정책을 발표했다.",
									},
									display_date: "2026-04-25T00:00:00Z",
									promo_items: { basic: { url: "https://img.chosun.com/photo.jpg" } },
								},
							],
						},
					},
				},
			};
			const html = `<html><head></head><body><script>Fusion.contentCache=${JSON.stringify(cacheValue)};Fusion.layout="foo";</script></body></html>`;
			const articles = scraper.parse(html);
			expect(articles).toHaveLength(1);
			expect(articles[0]).toEqual({
				title: "경제 위기 대응",
				url: "https://www.chosun.com/opinion/editorial/2026/04/25/ABCDEF/",
				summary: "정부가 경제 위기에 대응하기 위한 새로운 정책을 발표했다.",
				published_at: "2026-04-25T09:00:00+09:00",
			});
		});

		it("ignores non-editorial entries in Fusion.contentCache", () => {
			const cacheValue = {
				"story-feed": {
					"{}": {
						data: {
							content_elements: [
								{
									headlines: { basic: "칼럼 기사" },
									canonical_url: "/opinion/column/2026/04/25/XYZ/",
									description: { basic: "칼럼 설명" },
									display_date: "2026-04-25T00:00:00Z",
								},
								{
									headlines: { basic: "사설 기사" },
									canonical_url: "/opinion/editorial/2026/04/25/ZZZ/",
									description: { basic: "사설 설명" },
									display_date: "2026-04-25T00:00:00Z",
								},
							],
						},
					},
				},
			};
			const html = `<html><body><script>Fusion.contentCache=${JSON.stringify(cacheValue)};Fusion.layout="x";</script></body></html>`;
			const articles = scraper.parse(html);
			expect(articles).toHaveLength(1);
			expect(articles[0].url).toContain("/opinion/editorial/");
		});
	});

	describe("scrape", () => {
		afterEach(() => {
			vi.useRealTimers();
			vi.unstubAllGlobals();
			vi.restoreAllMocks();
		});

		it("reads editorials from Google News only through the fallback listing", async () => {
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			const xml = `<rss><channel><title>Google News</title>
				<item><title><![CDATA[ [사설] 첫 제목 - 조선일보 ]]></title><link>https://news.google.com/rss/articles/A?oc=5</link><pubDate>Fri, 13 Mar 2026 15:00:00 GMT</pubDate></item>
				<item><title>A &amp;amp; B &#39;제목&#39;</title><link>https://www.chosun.com/opinion/editorial/2026/03/14/B/</link><pubDate>Fri, 13 Mar 2026 16:00:00 GMT</pubDate></item>
				<item><title>경제 기사</title><link>https://news.google.com/rss/articles/C</link></item>
				<item><title>[사설] 링크 없음</title></item>
				<item><title>사설 구급차 교차로 신호위반 사고… 이송 환자 숨져 - 조선일보</title><link>https://news.google.com/rss/articles/D</link></item>
				<item><title>오세훈 복귀에 장동혁 체제 겨냥한 내년 2월 거사설 - 조선일보</title><link>https://news.google.com/rss/articles/E</link></item>
			</channel></rss>`;
			vi.stubGlobal(
				"fetch",
				vi.fn(async (url: string) => {
					if (url.includes("/pf/api/")) return Response.json({});
					return new Response(url.startsWith("https://news.google.com/") ? xml : "<html></html>");
				}),
			);

			await expect(scraper.scrape()).rejects.toThrow("No editorials");
			expect(await scraper.scrapeFallback()).toEqual([
				{
					title: "첫 제목",
					url: "https://news.google.com/rss/articles/A?oc=5",
					summary: null,
					published_at: "2026-03-14T00:00:00+09:00",
				},
				{
					title: "A &amp; B '제목'",
					url: "https://www.chosun.com/opinion/editorial/2026/03/14/B/",
					summary: null,
					published_at: "2026-03-14T01:00:00+09:00",
				},
			]);
			expect(warn.mock.calls.map(([message]) => message)).toEqual([
				"[CRON] 조선일보: API listed no editorials",
				"[CRON] 조선일보: editorial page listed no editorials",
			]);
		});

		it("asks the story feed for the editorial section without a trailing slash", async () => {
			const fetch = vi.fn(async (_url: string) =>
				Response.json({
					content_elements: [
						{ headlines: { basic: "사설" }, canonical_url: "/opinion/editorial/2026/12/25/A/" },
					],
				}),
			);
			vi.stubGlobal("fetch", fetch);

			expect(await scraper.scrape()).toHaveLength(1);
			expect(fetch).toHaveBeenCalledOnce();
			const url = new URL(fetch.mock.calls[0][0]);
			expect(url.origin + url.pathname).toBe(
				"https://www.chosun.com/pf/api/v3/content/fetch/story-feed",
			);
			expect(JSON.parse(url.searchParams.get("query") ?? "")).toEqual({
				excludeContentTypes: "gallery, video",
				expandRelated: true,
				includeContentTypes: "story",
				includeSections: "/opinion/editorial",
				size: 20,
			});
		});

		it("logs every failed listing and rejects when none has editorials", async () => {
			vi.useFakeTimers();
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			vi.stubGlobal(
				"fetch",
				vi.fn(async () => new Response("", { status: 403 })),
			);

			const publisher = expect(scraper.scrape()).rejects.toThrow("No editorials");
			await vi.runAllTimersAsync();
			await publisher;
			const fallback = expect(scraper.scrapeFallback()).rejects.toThrow("Google News");
			await vi.runAllTimersAsync();
			await fallback;

			expect(warn.mock.calls.map(([message]) => message)).toEqual([
				"[CRON] 조선일보: API failed",
				"[CRON] 조선일보: editorial page failed",
				"[CRON] 조선일보: Google News failed",
			]);
		});
	});
});
