import { afterEach, describe, expect, it, vi } from "vitest";
import { getAllArticlesForFeed } from "../../src/db/repository";
import { feedSources, newspaperSources } from "../../src/feeds";
import worker from "../../src/index";
import { getAllScrapers } from "../../src/scrapers";
import { getPublicScrapers } from "../../src/scrapers/public";
import type { Article } from "../../src/types";

vi.mock("../../src/db/repository", () => ({ getAllArticlesForFeed: vi.fn() }));

const article: Article = {
	newspaper: "다모앙 뉴스",
	title: "A < B & C\u0001 😀",
	summary: "]]> 'quote'",
	published_at: "2026-12-12T01:30:00+09:00",
	url: "https://damoang.net/new/123",
};
const db = {} as D1Database;
function request(suffix: string) {
	return worker.fetch(new Request(`https://example.com/api/feed${suffix}`), { DB: db });
}

describe("RSS subscriptions", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.clearAllMocks();
	});

	it("redirects the old app root to the unified feed", async () => {
		const response = await worker.fetch(new Request("https://example.com/"), { DB: db });
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("/api/feed/all");
		expect(getAllArticlesForFeed).not.toHaveBeenCalled();
	});

	it.each(["/", "/api/feed", "/api/feed/all"])(
		"keeps %s readable by browser RSS readers",
		async (path) => {
			vi.mocked(getAllArticlesForFeed).mockResolvedValue([]);
			const origin = "https://reader.example";
			const request = new Request(new URL(path, "https://example.com"), {
				headers: { Origin: origin },
			});
			const response = await worker.fetch(request, { DB: db });
			expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
		},
	);

	it.each([
		["GET", "/api/articles"],
		["GET", "/api/article-content"],
		["GET", "/api/bookmarks"],
		["POST", "/api/bookmarks"],
		["POST", "/api/scrape"],
		["POST", "/api/feed/all"],
	])("does not serve %s %s", async (method, path) => {
		const request = new Request(new URL(path, "https://example.com"), { method });
		const response = await worker.fetch(request, { DB: db });
		expect(response.status).toBe(404);
		expect(getAllArticlesForFeed).not.toHaveBeenCalled();
	});

	it("keeps the legacy feed and covers all newspaper scrapers", async () => {
		const { nars, ccourt, scourt } = feedSources;
		expect(Object.values(newspaperSources).sort()).toEqual(
			getAllScrapers()
				.map((s) => s.name)
				.sort(),
		);
		expect([nars, ccourt, scourt].sort()).toEqual(
			getPublicScrapers()
				.map((s) => s.name)
				.sort(),
		);
		vi.mocked(getAllArticlesForFeed).mockResolvedValue([]);
		const response = await request("");
		expect(await response.text()).toContain("<title>Opinion Parser</title>");
		expect(getAllArticlesForFeed).toHaveBeenCalledWith(db, 50, undefined);
	});

	const channels = Object.entries({ ...feedSources, all: "전체 뉴스와 오피니언" });
	it.each(channels)("serves %s from storage only", async (source, title) => {
		const fetch = vi.fn();
		vi.stubGlobal("fetch", fetch);
		vi.mocked(getAllArticlesForFeed).mockResolvedValue([
			article,
			{ ...article, published_at: "bad" },
		]);
		const response = await request(`/${source}`);
		expect(response.headers.get("content-type")).toContain("application/rss+xml");
		const xml = await response.text();
		expect(xml).toContain(`<title>${title}</title>`);
		expect(xml).toContain("<link>https://github.com/kadragon/rss-bridge-cf</link>");
		expect(getAllArticlesForFeed).toHaveBeenCalledWith(db, 50, source);
		expect(fetch).not.toHaveBeenCalled();
		expect(xml.match(/<item>/g)).toHaveLength(1);
		expect(xml).toContain("A &lt; B &amp; C 😀");
		expect(xml).toContain("]]&gt; &#39;quote&#39;");
		expect(xml).toContain("<pubDate>Fri, 11 Dec 2026 16:30:00 GMT</pubDate>");
		expect(xml).toContain(`<guid isPermaLink="true">${article.url}</guid>`);
	});

	it("identifies each article by its own source and complete link in the combined feed", async () => {
		vi.mocked(getAllArticlesForFeed).mockResolvedValue([
			{ ...article, newspaper: feedSources.scourt, url: "https://example.org/case?id=1&kind=2" },
			article,
		]);
		const xml = await (await request("/all")).text();
		const [, first, second] = xml.split("<item>");
		const link = "https://example.org/case?id=1&amp;kind=2";
		expect(first).toContain(`<link>${link}</link>`);
		expect(first).toContain(`<guid isPermaLink="true">${link}</guid>`);
		expect(first).toContain(`<category>${feedSources.scourt}</category>`);
		expect(second).toContain(`<category>${article.newspaper}</category>`);
	});

	it("rejects unregistered sites before querying D1", async () => {
		expect((await request("/constructor")).status).toBe(404);
		expect(getAllArticlesForFeed).not.toHaveBeenCalled();
	});
});
