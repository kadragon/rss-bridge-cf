import type { ScrapedArticle } from "./types";

const DEFAULT_HEADERS: Record<string, string> = {
	"User-Agent":
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
	Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
	"Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
};

export async function fetchWithRetry(
	url: string,
	options: RequestInit = {},
	maxRetries = 2,
	readBody: (response: Response) => Promise<string> = (response) => response.text(),
): Promise<string> {
	const mergedOptions: RequestInit = {
		...options,
		headers: {
			...DEFAULT_HEADERS,
			...options.headers,
		},
	};

	let lastError: Error | null = null;

	for (let attempt = 0; attempt <= maxRetries; attempt++) {
		try {
			const response = await fetch(url, {
				...mergedOptions,
				signal: options.signal ?? AbortSignal.timeout(15_000),
			});
			if (response.ok) {
				// The deadline can abort the stream after headers have arrived.
				return await readBody(response);
			}
			lastError = new Error(`HTTP ${response.status}: ${response.statusText}`);
			await response.body?.cancel().catch((error) => {
				console.warn("[CRON] Failed to cancel HTTP error body", error);
			});
		} catch (error) {
			lastError = error instanceof Error ? error : new Error(String(error));
		}

		if (attempt < maxRetries) {
			await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
		}
	}

	throw lastError ?? new Error(`Failed to fetch ${url}`);
}

export function selectPendingSummaries(
	articles: ScrapedArticle[],
	stored: ReadonlyMap<string, boolean>,
	{ limit, hourlyStep }: { limit: number; hourlyStep: number },
): ScrapedArticle[] {
	const fresh = articles.filter((item) => !stored.has(item.url));
	const retry = articles.filter((item) => stored.get(item.url) === false);
	const hour = Math.floor(Date.now() / 3_600_000);
	const offset = retry.length ? (hour * hourlyStep) % retry.length : 0;
	return [...fresh, ...retry.slice(offset), ...retry.slice(0, offset)].slice(0, limit);
}

/** Treat local dates as KST and use the current KST time for missing or unparseable dates. */
export function parseDate(dateStr?: string | null): string {
	if (!dateStr) return toKstIso(new Date());

	// Date-only listings use KST midnight.
	const localMatch = dateStr
		.trim()
		.match(
			/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/,
		);
	if (localMatch) {
		const [, y, m, d, h = "00", min = "00", sec = "00"] = localMatch;
		const kst = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}T${h.padStart(2, "0")}:${min}:${sec}+09:00`;
		// Date can normalize an impossible day into the next month.
		const parsed = new Date(kst);
		return Number.isFinite(parsed.getTime()) && toKstIso(parsed) === kst
			? kst
			: toKstIso(new Date());
	}

	// RFC 2822 or ISO with timezone — parse normally then format as KST
	const date = new Date(dateStr);
	if (Number.isNaN(date.getTime())) {
		return toKstIso(new Date());
	}
	return toKstIso(date);
}

export function stripHtmlTags(html: string): string {
	let result = html;
	let prev: string;
	do {
		prev = result;
		result = prev.replace(/<[^>]*>/g, "");
	} while (result !== prev);
	// Strip orphaned angle brackets left by malformed/nested tags (e.g. <scr<x>ipt>)
	return result.replace(/[<>]/g, "");
}

function fromEntityCode(code: number): string {
	// String.fromCodePoint throws above the Unicode range
	return code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
}

export function decodeEntities(text: string): string {
	return text
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&apos;/g, "'")
		.replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => fromEntityCode(Number.parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_, dec) => fromEntityCode(Number.parseInt(dec, 10)))
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&"); // must be last: prevents double-unescaping of &amp;lt; → <
}

export function cleanText(html: string): string {
	return decodeEntities(stripHtmlTags(html)).replace(/\s+/g, " ").trim();
}

/** Removes the label that newspapers put before editorial headlines. */
export function stripEditorialLabel(title: string): string {
	return title.replace(/^\[사설\]\s*/, "").trim();
}

/** Date 객체를 KST ISO 8601 문자열로 변환 */
export function toKstIso(date: Date): string {
	const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
	const y = kst.getUTCFullYear();
	const m = String(kst.getUTCMonth() + 1).padStart(2, "0");
	const d = String(kst.getUTCDate()).padStart(2, "0");
	const h = String(kst.getUTCHours()).padStart(2, "0");
	const min = String(kst.getUTCMinutes()).padStart(2, "0");
	const sec = String(kst.getUTCSeconds()).padStart(2, "0");
	return `${y}-${m}-${d}T${h}:${min}:${sec}+09:00`;
}
