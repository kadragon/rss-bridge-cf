import { describe, expect, it } from "vitest";
import { DongaScraper } from "../../src/scrapers/donga";

const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>동아일보 사설</title>
    <item>
      <title><![CDATA[[사설] 경제 위기 대응, 정부의 역할이 중요하다]]></title>
      <link>https://www.donga.com/news/article/all/20260314/001</link>
      <description><![CDATA[경제 위기 상황에서 정부의 적극적인 대응이 필요하다는 내용의 사설입니다.]]></description>
      <pubDate>Fri, 14 Mar 2026 00:00:00 +0900</pubDate>
    </item>
    <item>
      <title><![CDATA[스포츠 소식]]></title>
      <link>https://www.donga.com/news/article/all/20260314/002</link>
      <description><![CDATA[스포츠 관련 기사]]></description>
      <pubDate>Fri, 14 Mar 2026 00:00:00 +0900</pubDate>
    </item>
    <item>
      <title><![CDATA[[사설] 교육 개혁의 방향]]></title>
      <link>https://www.donga.com/news/article/all/20260314/003</link>
      <description><![CDATA[교육 개혁에 대한 논의]]></description>
      <pubDate>Thu, 13 Mar 2026 00:00:00 +0900</pubDate>
    </item>
  </channel>
</rss>`;

describe("DongaScraper", () => {
	it("recognizes editorial labels after XML whitespace references", () => {
		const xml = sampleRss.replace(
			"<![CDATA[[사설] 교육 개혁의 방향]]>",
			"&#32;[사설] 교육 개혁의 방향",
		);
		expect(scraper.parse(xml)).toEqual(scraper.parse(sampleRss));
	});

	const scraper = new DongaScraper();

	it("has correct newspaper name", () => {
		expect(scraper.name).toBe("동아일보");
	});

	it("parses RSS XML and filters [사설] items only", () => {
		const articles = scraper.parse(sampleRss);
		expect(articles).toHaveLength(2);
	});

	it("keeps RSS items with XML attributes in listing order", () => {
		const xml = sampleRss.replace("<item>", '<item xml:lang="ko">');
		expect(scraper.parse(xml)).toEqual(scraper.parse(sampleRss));
	});

	it("does not mistake ordinary uses of 사설 for an editorial label", () => {
		const xml = sampleRss.replace("스포츠 소식", "사설 구급차 운영 실태");
		expect(scraper.parse(xml)).toEqual(scraper.parse(sampleRss));
	});

	it("strips [사설] prefix from title", () => {
		const articles = scraper.parse(sampleRss);
		expect(articles[0].title).toBe("경제 위기 대응, 정부의 역할이 중요하다");
	});

	it("extracts URL correctly", () => {
		const articles = scraper.parse(sampleRss);
		expect(articles[0].url).toBe("https://www.donga.com/news/article/all/20260314/001");
	});

	it("extracts summary from description", () => {
		const articles = scraper.parse(sampleRss);
		expect(articles[0].summary).toContain("경제 위기");
	});

	it("preserves publication times and decodes query parameters in editorial links", () => {
		expect(scraper.parse(sampleRss)[0].published_at).toBe("2026-03-14T00:00:00+09:00");
		const xml = `<item>
			<title>[사설] 제목</title>
			<link>https://www.donga.com/news/1?a=1&amp;b=2</link>
			<pubDate>Fri, 13 Mar 2026 16:30:00 GMT</pubDate>
		</item>`;
		expect(scraper.parse(xml)).toMatchObject([
			{
				url: "https://www.donga.com/news/1?a=1&b=2",
				published_at: "2026-03-14T01:30:00+09:00",
			},
		]);
	});

	it("returns empty array for empty RSS", () => {
		const articles = scraper.parse("<rss><channel></channel></rss>");
		expect(articles).toHaveLength(0);
	});

	it.each([
		'<img src="https://example.org/a.jpg">',
		'<p>&nbsp;<img src="https://example.org/a.jpg"></p>',
	])("treats the markup-only description %j as a missing summary", (description) => {
		const xml = `<item><title>[사설] 제목</title><link>https://www.donga.com/1</link><description><![CDATA[${description}]]></description></item>`;
		expect(scraper.parse(xml)[0].summary).toBeNull();
	});
});
