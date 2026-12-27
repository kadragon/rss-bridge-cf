import { afterEach, describe, expect, it, vi } from "vitest";
import { feedSources } from "../../src/feeds";
import { getPublicScrapers } from "../../src/scrapers/public";

function collect(key: "nars" | "ccourt" | "scourt") {
	const source = getPublicScrapers().find((item) => item.name === feedSources[key]);
	if (!source) throw new Error(key);
	return source.scrape();
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe("Public listings", () => {
	it("retries a listing when its body times out after HTTP 200", async () => {
		vi.useFakeTimers();
		const interrupted = new ReadableStream({
			start(controller) {
				controller.error(new DOMException("Body timed out", "TimeoutError"));
			},
		});
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(new Response(interrupted))
			.mockResolvedValueOnce(Response.json({ resultListData: [] }));
		vi.stubGlobal("fetch", fetch);
		const result = expect(collect("scourt")).resolves.toEqual([]);
		await Promise.all([result, vi.runAllTimersAsync()]);
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it("retries a timed-out listing with a fresh deadline", async () => {
		vi.useFakeTimers();
		const first = new AbortController();
		vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(first.signal);
		const fetch = vi.fn(async (_url: string, { signal }: RequestInit) => {
			if (fetch.mock.calls.length === 1) first.abort();
			signal?.throwIfAborted();
			return Response.json({ resultListData: [] });
		});
		vi.stubGlobal("fetch", fetch);

		const result = expect(collect("scourt")).resolves.toEqual([]);
		await Promise.all([result, vi.runAllTimersAsync()]);
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it("uses the NARS policy research dataset and only links official PDFs", async () => {
		const report = {
			BOOKNM: "돌봄 AI &amp; 정책",
			PDFFILEURL: "http://www.nars.go.kr/fileDownload2.do?doc_id=abc&fileName=report.pdf",
			INSERTDT: "2026-11-23",
		};
		const row = [
			report,
			{ ...report, PDFFILEURL: report.PDFFILEURL.replace("go.kr", "go.kr.example.com") },
			{ ...report, INSERTDT: "2026-02-29" },
			{ ...report, INSERTDT: null },
		];
		const fetch = vi
			.fn()
			.mockResolvedValue(Response.json({ nijtjlghaowvisahk: [{ head: [] }, { row }] }));
		vi.stubGlobal("fetch", fetch);
		expect(await collect("nars")).toMatchObject([
			{
				title: "돌봄 AI & 정책",
				url: "https://www.nars.go.kr/fileDownload2.do?doc_id=abc&fileName=report.pdf",
				published_at: "2026-11-23T00:00:00+09:00",
			},
		]);
		expect(fetch.mock.calls[0][0]).toContain("/openapi/nijtjlghaowvisahk?");
	});

	it("finds the latest hearing month across New Year in Korea and keeps separate cases", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-12-31T15:30:00Z"));
		const decision = {
			eventno: "2023헌가13",
			eventname: "위헌제청",
			endrsta: "위헌",
			adjudgedate: "20261126",
		};
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ result: [] }))
			.mockResolvedValueOnce(
				Response.json({ result: [{ adjudgeMonth: "11" }, { adjudgeMonth: "09" }] }),
			)
			.mockResolvedValueOnce(
				Response.json({ result: [decision, { ...decision, eventno: "2023헌가21" }] }),
			);
		vi.stubGlobal("fetch", fetch);
		const articles = await collect("ccourt");
		expect(fetch.mock.calls.map(([, init]) => init.body)).toEqual([
			"searchKeyword=2027",
			"searchKeyword=2026",
			"searchKeyword=202611&searchKeyword2=all&cbIdx=1195",
		]);
		expect(articles).toHaveLength(2);
		expect(articles[0]).toMatchObject({
			title: "2023헌가13 위헌제청",
			summary: "위헌",
			url: `https://ecourt.ccourt.go.kr/main/guide/view/caseAsk.do?eventNo=${encodeURIComponent(decision.eventno)}`,
			published_at: "2026-11-26T00:00:00+09:00",
		});
		expect(articles[0].url).not.toBe(articles[1].url);
	});

	it("requests the general administration facet and rechecks both class and court", async () => {
		const decision = {
			SEQ_NO: 425156,
			CASE_CLASS_DESC: "일반행정",
			LAW_DESC: "대법원",
			TITLE: "추가분담금징수결정등취소 <일반행정 사건>",
			CASE_NUM: "2025두34708",
			DECI_DATE: "2026. 12. 03.",
		};
		const resultListData = [
			decision,
			{ ...decision, SEQ_NO: 2, CASE_CLASS_DESC: "조세" },
			{ ...decision, SEQ_NO: 3, CASE_CLASS_DESC: "민사" },
			{ ...decision, SEQ_NO: 4, LAW_DESC: "서울고등법원" },
			{ ...decision, SEQ_NO: 5, CASE_CLASS_DESC: null },
		];
		const fetch = vi.fn().mockResolvedValue(Response.json({ resultListData }));
		vi.stubGlobal("fetch", fetch);
		expect(await collect("scourt")).toMatchObject([
			{
				title: "2025두34708 추가분담금징수결정등취소 <일반행정 사건>",
				url: "https://library.scourt.go.kr/search/judg/judgDetail?seqNo=425156&kindCode=2&langCode=",
				published_at: "2026-12-03T00:00:00+09:00",
			},
		]);
		const query = new URL(fetch.mock.calls[0][0]).searchParams;
		expect(query.get("facet_case_class")).toBe(encodeURIComponent("일반행정"));
		expect(query.get("search_kind")).toBe("2");
		expect(query.get("param_orderby_item")).toBe("DECI_DATE");
		expect(query.get("param_lib_orderby")).toBe("DESC");
	});
});
