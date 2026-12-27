import { describe, expect, it } from "vitest";
import { KhanScraper } from "../../src/scrapers/khan";

const sampleHtml = `
<ul id="recentList">
	<li>
		<article>
			<picture>
				<img src="https://img.khan.co.kr/news/test.jpg" alt="[사설] 테스트 사설 제목" loading="lazy">
			</picture>
			<div>
				<a href="https://www.khan.co.kr/article/202603131804001" title="[사설] 테스트 사설 제목">[사설] 테스트 사설 제목</a>
				<p class="desc">사설 내용 요약입니다. 이것은 테스트 데이터입니다.</p>
				<p class="date">2026.03.13 18:04</p>
			</div>
		</article>
	</li>
	<li>
		<article>
			<picture>
				<img src="https://img.khan.co.kr/news/test2.jpg" alt="[사설] 두번째 사설" loading="lazy">
			</picture>
			<div>
				<a href="https://www.khan.co.kr/article/202603121854011" title="[사설] 두번째 사설">[사설] 두번째 사설</a>
				<p class="desc">두번째 사설의 요약 내용입니다.</p>
				<p class="date">2026.03.12 18:54</p>
			</div>
		</article>
	</li>
</ul>`;

describe("KhanScraper", () => {
	const scraper = new KhanScraper();

	it("parses articles from HTML", () => {
		const articles = scraper.parse(sampleHtml);
		expect(articles).toHaveLength(2);
	});

	it("strips [사설] prefix from title", () => {
		const articles = scraper.parse(sampleHtml);
		expect(articles[0].title).toBe("테스트 사설 제목");
	});

	it("extracts absolute URL", () => {
		const articles = scraper.parse(sampleHtml);
		expect(articles[0].url).toBe("https://www.khan.co.kr/article/202603131804001");
	});

	it("extracts summary from desc", () => {
		const articles = scraper.parse(sampleHtml);
		expect(articles[0].summary).toContain("사설 내용 요약");
	});

	it.each(["", " <b> </b> "])("treats an empty desc %j as a missing summary", (desc) => {
		const html = sampleHtml.replace(/(<p class="desc">)[^<]*/, `$1${desc}`);
		expect(scraper.parse(html)[0].summary).toBeNull();
	});

	it("parses date correctly", () => {
		const articles = scraper.parse(sampleHtml);
		expect(articles[0].published_at).toMatch(/2026-03-13/);
	});

	it("takes the time from the article number when the date is relative", () => {
		const html = sampleHtml
			.replace("202603131804001", "202612241821001")
			.replace("2026.03.13 18:04", "14시간 전");
		expect(scraper.parse(html)[0].published_at).toBe("2026-12-24T18:21:00+09:00");
	});

	it("keeps an absolute date that differs from the article number", () => {
		const html = sampleHtml.replace("2026.03.13 18:04", "2026.03.13 19:30");
		expect(scraper.parse(html)[0].published_at).toBe("2026-03-13T19:30:00+09:00");
	});

	it("falls back to editorial links when the list item has no link", () => {
		const url = "https://www.khan.co.kr/article/123";
		const html = `<ul><li><article>Missing link</article></li></ul>
			<a href="${url}">[사설] 제목</a>`;
		expect(scraper.parse(html)).toMatchObject([{ title: "제목", url }]);
	});

	it("returns empty for HTML without articles", () => {
		const articles = scraper.parse("<html><body>No articles</body></html>");
		expect(articles).toHaveLength(0);
	});
});
