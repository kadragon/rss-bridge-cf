import { describe, expect, it } from "vitest";
import { HaniScraper } from "../../src/scrapers/hani";

describe("HaniScraper", () => {
	const scraper = new HaniScraper();

	it("has correct newspaper name", () => {
		expect(scraper.name).toBe("한겨레");
	});

	describe("parse", () => {
		const nextData = (articleList: object[]) =>
			`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
				props: { pageProps: { listData: { articleList }, mostReadArticleList: [] } },
			})}</script>`;

		it("parses articles from the __NEXT_DATA__ list", () => {
			const html = nextData([
				{
					id: 12345,
					title: "[사설] 제목 1",
					prologue: "요약 내용",
					createDate: "2026-03-14 09:00",
					url: "/arti/opinion/editorial/12345.html",
				},
				{ id: 67890, title: "제목 2", url: "https://www.hani.co.kr/arti/67890.html" },
			]);

			const articles = scraper.parse(html);
			expect(articles).toHaveLength(2);
			expect(articles[0]).toEqual({
				title: "[사설] 제목 1",
				url: "https://www.hani.co.kr/arti/opinion/editorial/12345.html",
				summary: "요약 내용",
				published_at: "2026-03-14T09:00:00+09:00",
			});
			expect(articles[1]).toMatchObject({
				title: "제목 2",
				url: "https://www.hani.co.kr/arti/67890.html",
				summary: null,
			});
		});

		it("keeps later articles after a malformed entry in the Next.js listing", () => {
			const html = nextData([
				{ title: "첫 기사", url: "/arti/opinion/editorial/1.html" },
				{ title: "잘못된 링크", url: 2 },
				{ title: "다음 기사", url: "/arti/opinion/editorial/3.html" },
			]);
			expect(scraper.parse(html).map(({ title }) => title)).toEqual(["첫 기사", "다음 기사"]);
		});

		it("stores the prologue as capped plain text", () => {
			const item = (id: number, prologue: string) => ({
				title: `제목 ${id}`,
				url: `/arti/opinion/editorial/${id}.html`,
				prologue,
			});
			const html = nextData([
				item(1, "<b>첫 줄</b>  &lt;i&gt;둘째&lt;/i&gt; &amp; 셋째"),
				item(2, "😀".repeat(250)),
			]);
			expect(scraper.parse(html).map(({ summary }) => summary)).toEqual([
				"첫 줄 둘째 & 셋째",
				"😀".repeat(200),
			]);
		});

		it("falls back to anchor parsing when __NEXT_DATA__ has no articleList", () => {
			const html = `
				<html><body>
				<script id="__NEXT_DATA__" type="application/json">
				{"props": {"pageProps": {"otherData": {}}}}
				</script>
				<a href="/arti/opinion/editorial/11111.html">사설: 앵커 기사</a>
				</body></html>
			`;

			const articles = scraper.parse(html);
			expect(articles).toHaveLength(1);
			expect(articles[0].title).toBe("사설: 앵커 기사");
			expect(articles[0].url).toBe("https://www.hani.co.kr/arti/opinion/editorial/11111.html");
		});

		it("falls back to anchor parsing when __NEXT_DATA__ is empty", () => {
			const html = `
				<html><body>
				<script id="__NEXT_DATA__" type="application/json">{}</script>
				<a href="/arti/opinion/editorial/22222.html">사설: 빈 데이터</a>
				</body></html>
			`;

			const articles = scraper.parse(html);
			expect(articles).toHaveLength(1);
			expect(articles[0].title).toBe("사설: 빈 데이터");
			expect(articles[0].url).toContain("hani.co.kr");
		});

		it("extracts articles from anchor tags with editorial links", () => {
			const html = `
				<div>
					<a href="/arti/opinion/editorial/33333.html">사설: 경제 성장</a>
					<a href="/arti/opinion/editorial/44444.html">사설: 교육 정책</a>
				</div>
			`;

			const articles = scraper.parse(html);
			expect(articles).toHaveLength(2);
			expect(articles[0].url).toBe("https://www.hani.co.kr/arti/opinion/editorial/33333.html");
			expect(articles[1].url).toBe("https://www.hani.co.kr/arti/opinion/editorial/44444.html");
		});

		it("returns empty for HTML with no editorial links", () => {
			const html = "<html><body>Hello</body></html>";
			const articles = scraper.parse(html);
			expect(articles).toHaveLength(0);
		});

		it("skips __NEXT_DATA__ articles without title", () => {
			const html = `
				<html><body>
				<script id="__NEXT_DATA__" type="application/json">
				{
					"props": {
						"pageProps": {
							"listData": {
								"articleList": [
									{
										"id": 11111,
										"title": "유효한 제목",
										"url": "/arti/opinion/editorial/11111.html"
									},
									{
										"id": 22222,
										"title": "",
										"url": "/arti/opinion/editorial/22222.html"
									},
									{
										"id": 33333,
										"url": "/arti/opinion/editorial/33333.html"
									}
								]
							}
						}
					}
				}
				</script>
				</body></html>
			`;

			const articles = scraper.parse(html);
			expect(articles).toHaveLength(1);
			expect(articles[0].title).toBe("유효한 제목");
		});

		it("resolves relative URLs to absolute URLs from __NEXT_DATA__", () => {
			const html = `
				<html><body>
				<script id="__NEXT_DATA__" type="application/json">
				{
					"props": {
						"pageProps": {
							"listData": {
								"articleList": [
									{
										"id": 55555,
										"title": "상대 경로 기사",
										"url": "/arti/opinion/editorial/55555.html"
									}
								]
							}
						}
					}
				}
				</script>
				</body></html>
			`;

			const articles = scraper.parse(html);
			expect(articles).toHaveLength(1);
			expect(articles[0].url).toBe("https://www.hani.co.kr/arti/opinion/editorial/55555.html");
		});

		it("splits the headline and prologue wrapped by one card link", () => {
			const card = (id: number, prologue: string) => {
				const link = `<a href="/arti/opinion/editorial/${id}.html" class="BaseArticleCard_link__Q3YFK">`;
				return `<li class="ArticleList_item___OGQO"><article class=""><div class="BaseArticleCard_card__LPGKf"><div class="BaseArticleCard_content__tYkEA">${link}<div class="BaseArticleCard_title__TVFqt" style="font-size:16px">[사설] <div>제목</div> ${id}</div>${prologue}</a><div class="BaseArticleCard_subinfo__RMIlU"><div class="BaseArticleCard_date__4R8Ru">2026-12-24 18:36</div></div></div>${link}<div class="BaseThumbnail_wrap__pkRwr"><img alt="[사설] 제목 ${id}" src="https://img.hani.co.kr/${id}.webp"/></div></a></div></article></li>`;
			};
			const html = `<ul>${card(1, '<p class="BaseArticleCard_prologue__vToX3">본문 <b>첫</b> 문장</p>')}${card(2, "")}</ul>`;

			const shared = { published_at: "2026-12-24T18:36:00+09:00" };
			expect(scraper.parse(html)).toMatchObject([
				{ ...shared, title: "[사설] 제목 1", summary: "본문 첫 문장" },
				{ ...shared, title: "[사설] 제목 2", summary: null },
			]);
		});

		it("reads anchor metadata only from the article's own list item", () => {
			const link = (id: number) => `<a href="/arti/opinion/editorial/${id}.html">사설 ${id}</a>`;
			const item = (id: number, meta: string) => `<li\n\tclass="item">${link(id)}${meta}</li>`;
			const meta = (id: number) =>
				`<p class="BaseArticleCard_prologue__vToX3">요약 ${id}</p><span>2026-03-0${id} 09:00</span><img src="https://img.hani.co.kr/${id}.jpg">`;
			// Article 2 is also linked above the list, and article 3 has no metadata
			const html = `${link(2)}<ul>${item(1, meta(1))}${item(2, meta(2))}${item(3, "")}</ul>`;

			const articles = scraper.parse(html).sort((a, b) => a.url.localeCompare(b.url));

			expect(articles).toHaveLength(3);
			for (const id of [1, 2]) {
				expect(articles[id - 1]).toMatchObject({
					summary: `요약 ${id}`,
					published_at: `2026-03-0${id}T09:00:00+09:00`,
				});
			}
			expect(articles[2]).toMatchObject({ summary: null });
			expect(articles[2].published_at).not.toMatch(/^2026-03-0/);
		});
	});
});
