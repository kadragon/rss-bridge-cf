import { feedSources } from "../feeds";
import { cleanText, fetchWithRetry, selectPendingSummaries } from "./base";
import type { ScrapedArticle } from "./types";

const origins = new Map<string, string>([
	[feedSources.joongang, "https://www.joongang.co.kr"],
	[feedSources.hani, "https://www.hani.co.kr"],
	[feedSources.chosun, "https://www.chosun.com"],
	[feedSources.khan, "https://www.khan.co.kr"],
	[feedSources.donga, "https://www.donga.com"],
]);

const MAX_PER_PAPER = 3;

const SUMMARY_MAX_CODEPOINTS = 200;

export function toPlainSummary(raw: string | undefined): string | null {
	if (typeof raw !== "string") return null;
	let text = cleanText(
		raw
			.replaceAll("&middot;", "·")
			.replaceAll("&hellip;", "…")
			.replaceAll("&lsquo;", "‘")
			.replaceAll("&rsquo;", "’")
			.replaceAll("&ldquo;", "“")
			.replaceAll("&rdquo;", "”"),
	);
	// Remove encoded HTML tags without dropping Korean titles such as <기생충>.
	let previous: string;
	do {
		previous = text;
		text = previous.replace(/<\/?[a-z][^<>]*>/gi, "");
	} while (text !== previous);
	text = text.replace(/\s+/g, " ").trim();
	if (!text) return null;
	return Array.from(text).slice(0, SUMMARY_MAX_CODEPOINTS).join("").trim();
}

async function readHead(response: Response): Promise<string> {
	const reader = response.body?.getReader();
	if (!reader) return "";
	const decoder = new TextDecoder();
	let head = "";
	try {
		while (head.length < 65536) {
			const { done, value } = await reader.read();
			if (done) break;
			head += decoder.decode(value, { stream: true });
			const end = head.search(/<\/head\s*>/i);
			if (end >= 0) return head.slice(0, end);
		}
		return head.slice(0, 65536);
	} finally {
		await reader.cancel();
	}
}

function preview(head: string, title: string): string | null {
	for (const [tag] of head.matchAll(/<meta\s+(?:"[^"]*"|'[^']*'|[^"'>])*>/gi)) {
		if (!/\s(?:name|property)\s*=\s*["'](?:og:)?description["']/i.test(tag)) continue;
		const value = tag.match(/\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
		if (!value) continue;
		const text = toPlainSummary(value[1] ?? value[2]);
		if (text && text !== title) return text;
	}
	return null;
}

export async function fillOpinionPreviews(missing: ScrapedArticle[], stored: Map<string, boolean>) {
	const candidates = missing.filter(({ url, newspaper }) => {
		const parsed = URL.parse(url);
		return parsed && parsed.origin === origins.get(newspaper);
	});
	const pending = selectPendingSummaries(candidates, stored, {
		limit: MAX_PER_PAPER,
		hourlyStep: 1,
	});
	for (const item of pending) {
		try {
			const response = await fetchWithRetry(
				item.url,
				{ redirect: "manual", signal: AbortSignal.timeout(5000) },
				0,
			);
			item.summary = preview(await readHead(response), item.title);
		} catch (error) {
			console.warn(`[CRON] Preview unavailable for ${item.url}`, error);
		}
	}
}
