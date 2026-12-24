import { feedSources } from "../feeds";
import { decodeEntities, fetchWithRetry, parseDate, todayDateString } from "./base";
import type { ScrapedArticle, SourceScraper } from "./types";

type Row = Record<string, unknown>;

function rows(value: unknown): Row[] {
	if (!Array.isArray(value)) throw new Error("Missing public listing");
	return value.filter((row) => row && typeof row === "object");
}

function text(value: unknown): string {
	return typeof value === "string" ? decodeEntities(value).replace(/\s+/g, " ").trim() : "";
}

// Date-only listings must not fall back to the current time on malformed input.
function listingDate(value: unknown): string | null {
	const match = text(value).match(/^(\d{4})[-.]?\s*(\d{2})[-.]?\s*(\d{2})\.?$/);
	if (!match) return null;
	const date = match.slice(1).join("-");
	const parsed = Date.parse(date);
	return Number.isFinite(parsed) && new Date(parsed).getUTCDate() === Number(match[3])
		? parseDate(date)
		: null;
}

async function listing(url: string, body?: string): Promise<Row> {
	const response = await fetchWithRetry(
		url,
		{
			signal: AbortSignal.timeout(15000),
			...(body && {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body,
			}),
		},
		1,
	);
	return response.json<Row>();
}

function reportUrl(value: unknown): string | null {
	const link = text(value);
	const url = URL.canParse(link) ? new URL(link) : null;
	if (
		url?.hostname !== "www.nars.go.kr" ||
		url.pathname !== "/fileDownload2.do" ||
		!url.searchParams.get("doc_id")
	)
		return null;
	return `https://www.nars.go.kr/fileDownload2.do${url.search}`;
}

async function nars(): Promise<ScrapedArticle[]> {
	// Open Assembly dataset OUK015001119KD17086 corresponds to NARS CM0010.
	const data = await listing(
		"https://open.assembly.go.kr/portal/openapi/nijtjlghaowvisahk?Type=json&pIndex=1&pSize=5",
	);
	const reports = rows(data.nijtjlghaowvisahk)[1];
	return rows(reports?.row).flatMap((row) => {
		const title = text(row.BOOKNM);
		const url = reportUrl(row.PDFFILEURL);
		const published_at = listingDate(row.INSERTDT);
		if (!title || !url || !published_at) return [];
		return [
			{
				newspaper: feedSources.nars,
				title,
				url,
				published_at,
				summary: "정책연구 용역 보고서 (PDF)",
				image_url: null,
			},
		];
	});
}

const court = "https://www.ccourt.go.kr/site/kor/event/";

async function latestMonth(year: number): Promise<string | undefined> {
	const data = await listing(
		`${court}selectEcourtCdcEventdataYearMonthList.do`,
		`searchKeyword=${year}`,
	);
	return rows(data.result)
		.map((row) => text(row.adjudgeMonth))
		.filter((month) => /^(0[1-9]|1[0-2])$/.test(month))
		.sort()
		.at(-1);
}

async function ccourt(): Promise<ScrapedArticle[]> {
	let year = Number(todayDateString().slice(0, 4));
	let month = await latestMonth(year);
	if (!month) {
		year--;
		month = await latestMonth(year);
	}
	if (!month) return [];
	const data = await listing(
		`${court}selectAdjuList.do`,
		`searchKeyword=${year}${month}&searchKeyword2=all&cbIdx=1195`,
	);
	return rows(data.result).flatMap((row) => {
		const id = text(row.eventno);
		const name = text(row.eventname);
		const published_at = listingDate(row.adjudgedate);
		if (!id || !name || !published_at) return [];
		return [
			{
				newspaper: feedSources.ccourt,
				title: `${id} ${name}`,
				url: `https://ecourt.ccourt.go.kr/main/guide/view/caseAsk.do?eventNo=${encodeURIComponent(id)}`,
				published_at,
				summary: [text(row.endrsta), text(row.eventNickName)].filter(Boolean).join(" · ") || null,
				image_url: null,
			},
		];
	});
}

async function scourt(): Promise<ScrapedArticle[]> {
	// Match the double-encoded facet in the library's judgSearch.js.
	const facet = encodeURIComponent(encodeURIComponent("일반행정"));
	const data = await listing(
		"https://library.scourt.go.kr/api/decisionSearch/result?search_category=3,4,5,6&search_kind=2" +
			`&facet_search_yn=Y&facet_case_class=${facet}` +
			"&param_orderby_item=DECI_DATE&param_lib_orderby=DESC&param_lib_display=30&param_pageNo=1",
	);
	return rows(data.resultListData).flatMap((row) => {
		if (row.LAW_DESC !== "대법원" || row.CASE_CLASS_DESC !== "일반행정") return [];
		const id = row.SEQ_NO;
		const name = text(row.TITLE);
		const number = text(row.CASE_NUM);
		const published_at = listingDate(row.DECI_DATE);
		if (!Number.isSafeInteger(id) || !name || !number || !published_at) return [];
		return [
			{
				newspaper: feedSources.scourt,
				title: `${number} ${name}`,
				url: `https://library.scourt.go.kr/search/judg/judgDetail?seqNo=${id}&kindCode=2&langCode=`,
				published_at,
				summary: text(row.VOL_TITLE) || null,
				image_url: null,
			},
		];
	});
}

export function getPublicScrapers(): SourceScraper[] {
	return [
		{ name: feedSources.nars, scrape: nars },
		{ name: feedSources.ccourt, scrape: ccourt },
		{ name: feedSources.scourt, scrape: scourt },
	];
}
