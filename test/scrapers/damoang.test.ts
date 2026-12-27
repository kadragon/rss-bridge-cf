import { afterEach, describe, expect, it, vi } from "vitest";
import {
	parseContentFromResponse,
	parseDamoangRss,
	parsePostsFromResponse,
} from "../../src/parsers/damoang";
import { DamoangScraper } from "../../src/scrapers/damoang";

const item = `<item><title>News &amp; more</title><link>https://damoang.net/new/123</link>
	<pubDate>Fri, 11 Dec 2026 16:30:00 GMT</pubDate></item>`;

function list(...ids: number[]) {
	const posts: number[] = [];
	const data: unknown[] = [
		{ postsData: 1 },
		{ posts: 2 },
		posts,
		"News & more",
		"2026-12-12T01:30:00+09:00",
		false,
		true,
	];
	for (const id of ids) {
		const index = data.length;
		data.push(id, {
			id: index,
			title: 3,
			created_at: 4,
			is_notice: id === 200 ? 6 : 5,
			deleted_at: id === 201 ? 4 : -1,
		});
		posts.push(index + 1);
	}
	return JSON.stringify({ type: "data", nodes: [null, { type: "data", data }] });
}

const detail = JSON.stringify({
	type: "chunk",
	data: [{ transformedPostContent: 1 }, "<p>Hello &amp; hi</p><p>world</p>"],
});

describe("Damoang News", () => {
	it("ignores HTML links inside a CDATA description before the RSS link", () => {
		const xml = item.replace(
			"<link>",
			'<description><![CDATA[<link rel="stylesheet" href="style.css">]]></description><link>',
		);
		expect(parseDamoangRss(xml)).toMatchObject([
			{ url: "https://damoang.net/new/123", title: "News & more" },
		]);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("normalizes JSON and RSS links and dates and removes duplicate posts", () => {
		const expected = [
			{
				title: "News & more",
				url: "https://damoang.net/new/123",
				published_at: "2026-12-12T01:30:00+09:00",
				summary: null,
			},
		];
		const duplicate = list(123).replace("News & more", "Later copy");
		expect(parsePostsFromResponse(`${list(123, 123)}\n${duplicate}`)).toEqual(expected);
		expect(parseDamoangRss(item + item)).toEqual(expected);
	});

	it("keeps the canonical post and literal title when the fallback feed uses CDATA", () => {
		const xml = `<item>
			<title><![CDATA[News &amp; more]]></title>
			<link><![CDATA[https://damoang.net/new/123/?from=rss#top]]></link>
			<pubDate>Fri, 11 Dec 2026 16:30:00 GMT</pubDate>
		</item>`;
		expect(parseDamoangRss(xml)).toMatchObject([
			{ title: "News &amp; more", url: "https://damoang.net/new/123" },
		]);
	});

	it("skips notices, deletions, malformed references and invalid dates", () => {
		expect(parsePostsFromResponse(`bad\n${list(200, 123, 201, -1)}`)).toHaveLength(1);
		expect(parsePostsFromResponse(list(123).replace('"id":7', '"id":900'))).toEqual([]);
		expect(parsePostsFromResponse(list(123).replace("12-12", "02-30"))).toEqual([]);
		expect(parsePostsFromResponse(list(123).replace("created_at", "missing"))).toEqual([]);
		const bad =
			item.replace("damoang.net", "example.com") +
			item.replace(/<pubDate>.*?</, "<pubDate>invalid<");
		expect(parseDamoangRss(bad)).toEqual([]);
		expect(parseDamoangRss(bad + item)).toHaveLength(1);
	});

	it("reads deferred and inline body data as plain text", () => {
		expect(parseContentFromResponse(`{}\n${detail}`)).toBe("Hello & hi world");
		expect(parseContentFromResponse(JSON.stringify({ nodes: [JSON.parse(detail)] }))).toBe(
			"Hello & hi world",
		);
		expect(parseContentFromResponse("bad\n{}")).toBeNull();
	});

	it("requests only the JSON listing before checking D1 and caps large batches", async () => {
		const fetch = vi
			.fn()
			.mockResolvedValue(new Response(list(...Array.from({ length: 70 }, (_, i) => i + 1))));
		vi.stubGlobal("fetch", fetch);
		const result = await new DamoangScraper().scrape();
		expect(result.articles).toHaveLength(50);
		expect(result.fetchDetails).toBe(true);
		expect(fetch).toHaveBeenCalledExactlyOnceWith(
			"https://damoang.net/new/__data.json",
			expect.objectContaining({
				signal: expect.anything(),
				headers: { "User-Agent": "damoang-rss-publisher" },
			}),
		);
	});

	it("skips stored text, bounds detail requests and tolerates partial failures", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		let active = 0;
		let peak = 0;
		const fetch = vi.fn(async (url: string) => {
			peak = Math.max(peak, ++active);
			await Promise.resolve();
			active--;
			if (url.endsWith("/2/__data.json")) throw new Error("timeout");
			if (url.endsWith("/3/__data.json")) return new Response("", { status: 503 });
			return new Response(detail);
		});
		vi.stubGlobal("fetch", fetch);
		const articles = parsePostsFromResponse(list(...Array.from({ length: 20 }, (_, i) => i + 1)));
		await new DamoangScraper().fetchContent(articles, new Map([[articles[0].url, true]]));
		expect(fetch).toHaveBeenCalledTimes(12);
		expect(peak).toBe(3);
		expect(fetch.mock.calls[0][0]).toBe("https://damoang.net/new/2/__data.json");
		expect(articles.slice(0, 4).map((a) => a.summary)).toEqual([
			null,
			null,
			null,
			"Hello & hi world",
		]);
	});

	it("distinguishes an image-only post from an unreadable detail", () => {
		const image = JSON.stringify({
			data: [{ transformedPostContent: 1 }, "<img src='image.jpg'>"],
		});
		expect(parseContentFromResponse(image)).toBe("");
		expect(parseContentFromResponse("{}")).toBeNull();
	});

	it("preserves escaped text after removing markup", () => {
		const quote = JSON.stringify({
			data: [{ transformedPostContent: 1 }, "<p>&lt;속보&gt; 뉴스</p>"],
		});
		expect(parseContentFromResponse(quote)).toBe("<속보> 뉴스");
	});

	it("puts new posts first and rotates retries for older failures", async () => {
		const articles = parsePostsFromResponse(list(...Array.from({ length: 25 }, (_, i) => i + 1)));
		const stored = new Map(articles.slice(0, 24).map((a) => [a.url, false]));
		const fetch = vi.fn(async (_url: string) => new Response("{}"));
		vi.stubGlobal("fetch", fetch);
		const clock = vi.spyOn(Date, "now").mockReturnValue(0);
		const scraper = new DamoangScraper();
		await scraper.fetchContent(articles, stored);
		expect(fetch.mock.calls[0][0]).toContain("/new/25/");
		expect(fetch.mock.calls[1][0]).toContain("/new/1/");
		stored.set(articles[24].url, true);
		clock.mockReturnValue(3600000);
		await scraper.fetchContent(articles, stored);
		expect(fetch.mock.calls[12][0]).toContain("/new/13/");
		expect(fetch).toHaveBeenCalledTimes(24);
	});

	it.each([403, 200])(
		"uses the official feed once after HTTP %i with no usable JSON",
		async (status) => {
			vi.spyOn(console, "warn").mockImplementation(() => {});
			const fetch = vi
				.fn()
				.mockResolvedValueOnce(new Response("Unavailable", { status }))
				.mockResolvedValueOnce(new Response(item));
			vi.stubGlobal("fetch", fetch);
			const result = await new DamoangScraper().scrape();
			expect(result.fetchDetails).toBe(false);
			expect(result.articles).toHaveLength(1);
			expect(fetch).toHaveBeenCalledTimes(2);
			expect(fetch.mock.calls[1][0]).toBe("https://damoang.net/rss/new");
		},
	);

	it("reports an outage without retries", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const fetch = vi.fn().mockRejectedValue(new Error("timeout"));
		vi.stubGlobal("fetch", fetch);
		await expect(new DamoangScraper().scrape()).rejects.toThrow("timeout");
		expect(fetch).toHaveBeenCalledTimes(2);
	});
});
