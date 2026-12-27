import { afterEach, describe, expect, it, vi } from "vitest";
import {
	decodeEntities,
	fetchWithRetry,
	parseDate,
	stripEditorialLabel,
	stripHtmlTags,
	toKstIso,
} from "../../src/scrapers/base";

describe("fetchWithRetry", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("bounds newspaper requests even without a caller-supplied timeout", async () => {
		const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response("ok"));
		vi.stubGlobal("fetch", fetch);
		await fetchWithRetry("https://example.org");
		expect(fetch.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
	});

	it("cancels each error body before retrying or reporting the HTTP error", async () => {
		vi.useFakeTimers();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const cancel = vi.fn().mockRejectedValue(new Error("Stream closed"));
		const fetch = vi.fn(
			async () =>
				new Response(new ReadableStream({ cancel }), { status: 403, statusText: "Forbidden" }),
		);
		vi.stubGlobal("fetch", fetch);

		const failure = expect(fetchWithRetry("https://example.org")).rejects.toThrow(
			"HTTP 403: Forbidden",
		);
		await vi.runAllTimersAsync();
		await failure;

		expect(fetch).toHaveBeenCalledTimes(3);
		expect(cancel).toHaveBeenCalledTimes(3);
		expect(cancel.mock.invocationCallOrder[0]).toBeLessThan(fetch.mock.invocationCallOrder[1]);
	});
});

describe("parseDate", () => {
	it("parses YYYY.MM.DD HH:MM as KST", () => {
		const result = parseDate("2026.03.14 00:34");
		expect(result).toBe("2026-03-14T00:34:00+09:00");
	});

	it("parses YYYY-MM-DD HH:MM as KST", () => {
		const result = parseDate("2026-03-13 18:11");
		expect(result).toBe("2026-03-13T18:11:00+09:00");
	});

	it("parses YYYY-MM-DD HH:MM:SS as KST", () => {
		const result = parseDate("2026-03-14 00:34:56");
		expect(result).toBe("2026-03-14T00:34:56+09:00");
	});

	it("keeps fractional local timestamps in KST and respects explicit offsets", () => {
		expect(parseDate("2026-12-31T23:59:59.123")).toBe("2026-12-31T23:59:59+09:00");
		expect(parseDate("2026-12-31T23:59:59.123Z")).toBe("2027-01-01T08:59:59+09:00");
	});

	it("parses date-only as KST midnight", () => {
		const result = parseDate("2026-03-14");
		expect(result).toBe("2026-03-14T00:00:00+09:00");
	});

	it("parses date-only with dots as KST midnight", () => {
		const result = parseDate("2026.03.14");
		expect(result).toBe("2026-03-14T00:00:00+09:00");
	});

	it("parses RFC 2822 date (from RSS) and converts to KST", () => {
		// Fri, 13 Mar 2026 23:30:00 +0900 → already KST
		const result = parseDate("Fri, 13 Mar 2026 23:30:00 +0900");
		expect(result).toBe("2026-03-13T23:30:00+09:00");
	});

	it("parses ISO date with Z and converts to KST", () => {
		// 2026-03-14T00:00:00Z → KST is +9h = 09:00
		const result = parseDate("2026-03-14T00:00:00Z");
		expect(result).toBe("2026-03-14T09:00:00+09:00");
	});

	it.each(["2026-02-29", "2026.04.31 12:30", "2026-12-31 25:00"])(
		"falls back to KST now for an impossible local date or time %s",
		(value) => {
			vi.useFakeTimers();
			try {
				vi.setSystemTime(new Date("2026-12-31T15:04:05Z"));
				expect(parseDate(value)).toBe("2027-01-01T00:04:05+09:00");
			} finally {
				vi.useRealTimers();
			}
		},
	);

	it("returns KST now for invalid date", () => {
		const result = parseDate("invalid");
		expect(result).toMatch(/\+09:00$/);
	});
});

describe("stripHtmlTags", () => {
	it("removes simple tags", () => {
		expect(stripHtmlTags("<p>hello</p>")).toBe("hello");
	});

	it("strips orphaned angle brackets from malformed nested tags", () => {
		// <scr<x>ipt>text</scr<x>ipt>: regex strips <scr<x> and </scr<x>, leaving "ipt>textipt>".
		// The final orphan-strip pass removes the remaining > characters.
		const result = stripHtmlTags("<scr<x>ipt>text</scr<x>ipt>");
		expect(result).not.toContain("<");
		expect(result).not.toContain(">");
		expect(result).toContain("text");
	});

	it("returns plain text unchanged", () => {
		expect(stripHtmlTags("no tags here")).toBe("no tags here");
	});
});

describe("decodeEntities", () => {
	it("decodes basic HTML entities", () => {
		expect(decodeEntities("&lt;div&gt;")).toBe("<div>");
	});

	it("does not double-unescape &amp;lt;", () => {
		// &amp;lt; should become &lt;, not <
		expect(decodeEntities("&amp;lt;")).toBe("&lt;");
	});

	it("decodes &amp; when not part of another entity", () => {
		expect(decodeEntities("Tom &amp; Jerry")).toBe("Tom & Jerry");
	});

	it("decodes numeric and hex entities", () => {
		expect(decodeEntities("&#65;&#x42;")).toBe("AB");
	});

	it("decodes numeric entities above U+FFFF", () => {
		expect(decodeEntities("&#128512;&#x1F600;")).toBe("😀😀");
	});

	it("replaces out-of-range numeric entities instead of throwing", () => {
		expect(decodeEntities("a&#1114112;b&#x110000;c")).toBe("a\ufffdb\ufffdc");
	});
});

describe("stripEditorialLabel", () => {
	it.each([
		["[사설] 제목", "제목"],
		["[사설]제목 ", "제목"],
		["제목 [사설] 인용", "제목 [사설] 인용"],
		["사설 구급차", "사설 구급차"],
		["[사설]", ""],
	])("turns %j into %j", (title, expected) => {
		expect(stripEditorialLabel(title)).toBe(expected);
	});
});

describe("toKstIso", () => {
	it("formats UTC Date as KST", () => {
		const utcDate = new Date("2026-03-14T00:00:00Z");
		const result = toKstIso(utcDate);
		expect(result).toBe("2026-03-14T09:00:00+09:00");
	});
});
