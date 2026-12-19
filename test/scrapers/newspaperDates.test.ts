import { afterEach, describe, expect, it, vi } from "vitest";
import { DongaScraper } from "../../src/scrapers/donga";
import { HaniScraper } from "../../src/scrapers/hani";
import { KhanScraper } from "../../src/scrapers/khan";

const khanLink = '<a href="https://www.khan.co.kr/article/123">[사설] 제목</a>';

describe("Missing newspaper publication dates", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it.each([
		[
			"Donga RSS",
			new DongaScraper(),
			"<item><title>[사설] 제목</title><link>https://www.donga.com/news/123</link></item>",
		],
		["Hani anchor", new HaniScraper(), '<a href="/arti/opinion/editorial/123.html">제목</a>'],
		["Khan anchor", new KhanScraper(), khanLink],
		["Khan item", new KhanScraper(), `<li><article>${khanLink}</article></li>`],
	])("uses the current KST timestamp for %s", (_, scraper, listing) => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-12-31T15:04:05.678Z"));
		expect(scraper.parse(listing)[0].published_at).toBe("2027-01-01T00:04:05+09:00");
	});
});
