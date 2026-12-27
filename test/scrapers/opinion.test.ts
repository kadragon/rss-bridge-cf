import { afterEach, expect, it, vi } from "vitest";
import { JoongangScraper } from "../../src/scrapers/joongang";
import { fillOpinionPreviews } from "../../src/scrapers/opinion";

afterEach(() => vi.unstubAllGlobals());

it("spends the preview budget on distinct article URLs", async () => {
	const scraper = new JoongangScraper();
	const items = [1, 1, 2, 3].map(
		(id) => `<li><h2 class="headline"><a href="/article/${id}">기사 ${id}</a></h2></li>`,
	);
	const articles = scraper.parse(`<ul class="story_list">${items.join("")}</ul>`);
	const fetch = vi.fn(
		async (_url: string) => new Response('<meta name="description" content="요약">'),
	);
	vi.stubGlobal("fetch", fetch);
	await fillOpinionPreviews(scraper.origin, articles, new Map());
	expect(fetch.mock.calls.map(([url]) => url)).toEqual([
		"https://www.joongang.co.kr/article/1",
		"https://www.joongang.co.kr/article/2",
		"https://www.joongang.co.kr/article/3",
	]);
});
