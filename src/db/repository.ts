import { feedSources, newspaperSources } from "../feeds";
import { toKstIso } from "../scrapers/base";
import type { ScrapedArticle } from "../scrapers/types";
import type { Article } from "../types";

/** Returns the number of new rows. Corrections and summary fills do not count. */
export async function insertArticles(
	db: D1Database,
	newspaper: string,
	articles: ScrapedArticle[],
	refreshTitles = false,
): Promise<number> {
	if (articles.length === 0) {
		return 0;
	}

	const scrapedAt = toKstIso(new Date());
	const statement = db.prepare(
		`INSERT INTO articles (newspaper, title, url, summary, published_at, scraped_at)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(url) DO UPDATE SET
		   title = CASE WHEN ?7 THEN excluded.title ELSE articles.title END,
		   summary = COALESCE(NULLIF(articles.summary, ''), excluded.summary, articles.summary)
		 WHERE articles.newspaper = excluded.newspaper
		   AND ((?7 AND articles.title <> excluded.title)
		        OR (excluded.summary IS NOT NULL
		            AND (articles.summary IS NULL OR (articles.summary = '' AND excluded.summary <> ''))))`,
	);

	// Google News may still use a previous headline after the publisher corrects it.
	const rememberTitle = db.prepare(
		`INSERT INTO article_title_aliases (article_id, title)
		 SELECT id, title FROM articles WHERE newspaper = ? AND url = ? AND title <> ?
		 ON CONFLICT(article_id, title) DO NOTHING`,
	);
	const batch: D1PreparedStatement[] = [];
	for (const article of articles) {
		const refresh = refreshTitles && article.title !== "";
		if (refresh) batch.push(rememberTitle.bind(newspaper, article.url, article.title));
		batch.push(
			statement.bind(
				newspaper,
				article.title,
				article.url,
				article.summary,
				article.published_at,
				scrapedAt,
				Number(refresh),
			),
		);
	}

	const urls = [...new Set(articles.map((article) => article.url))];
	const countStored = db
		.prepare(
			"SELECT COUNT(*) AS stored FROM articles WHERE url IN (SELECT value FROM json_each(?))",
		)
		.bind(JSON.stringify(urls));

	// The batch runs in order in one transaction, so the count sees the rows before the inserts
	const [counted] = await db.batch<{ stored: number }>([countStored, ...batch]);
	return urls.length - counted.results[0].stored;
}

/** Folds only what Google News changes in a headline: quote style, whitespace and Unicode form. */
function titleKey(title: string): string {
	return title
		.normalize("NFC")
		.replace(/[“”„‟]/g, '"')
		.replace(/[‘’‚‛]/g, "'")
		.replace(/\s+/g, " ")
		.trim();
}

/** Older Google News rows kept the publisher name that Google News appends to headlines. */
function storedTitleKeys(title: string, newspaper: string): string[] {
	const key = titleKey(title);
	const suffix = ` - ${newspaper}`;
	return key.endsWith(suffix) ? [key, key.slice(0, -suffix.length)] : [key];
}

/**
 * Inserts articles whose title is not stored yet for the newspaper, for listings
 * that link the same article under another URL. Removed articles count as stored.
 */
export async function insertUnstoredTitles(
	db: D1Database,
	newspaper: string,
	articles: ScrapedArticle[],
): Promise<number> {
	const titles = db.prepare(
		`SELECT id, title FROM articles WHERE newspaper = ?1 AND id > ?2
		 UNION ALL
		 SELECT articles.id, aliases.title FROM article_title_aliases AS aliases
		 JOIN articles ON articles.id = aliases.article_id
		 WHERE articles.newspaper = ?1 AND articles.id > ?2`,
	);
	const insert = db.prepare(
		`INSERT INTO articles (newspaper, title, url, summary, published_at, scraped_at)
		 SELECT ?1, value ->> '$.title', value ->> '$.url', value ->> '$.summary',
		        value ->> '$.published_at', ?2
		 FROM json_each(?3)
		 WHERE NOT EXISTS (SELECT 1 FROM articles WHERE newspaper = ?1 AND id > ?4)
		 ON CONFLICT(url) DO UPDATE SET summary = excluded.summary
		 WHERE articles.newspaper = excluded.newspaper
		   AND excluded.summary IS NOT NULL
		   AND (articles.summary IS NULL OR (articles.summary = '' AND excluded.summary <> ''))
		 RETURNING id, title`,
	);

	// Normalize in JS. Autoincrement IDs let us check only newer rows on a retry.
	let lastId = 0;
	let pending = articles;
	let { results } = await titles.bind(newspaper, lastId).all<{ id: number; title: string }>();
	for (;;) {
		const seen = new Set<string>();
		for (const { id, title } of results) {
			lastId = Math.max(lastId, id);
			for (const key of storedTitleKeys(title, newspaper)) seen.add(key);
		}
		pending = pending.filter(({ title }) => {
			const key = titleKey(title);
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
		if (!pending.length) return 0;

		// In one transaction, either read competing inserts or write our candidates.
		const [competing, written] = await db.batch<{ id: number; title: string }>([
			titles.bind(newspaper, lastId),
			insert.bind(newspaper, toKstIso(new Date()), JSON.stringify(pending), lastId),
		]);
		if (!competing.results.length) {
			// A summary fill returns an existing ID. Only new rows count.
			return new Set(written.results.map(({ id }) => id).filter((id) => id > lastId)).size;
		}
		results = competing.results;
	}
}

/**
 * Maps each stored URL to whether its summary was fetched. An empty summary counts as
 * missing, except for Damoang, which stores one for a post that holds only images.
 */
export async function storedSummaries(
	db: D1Database,
	newspaper: string,
	urls: string[],
): Promise<Map<string, boolean>> {
	const { results } = await db
		.prepare(
			`SELECT url, summary IS NOT NULL AND (summary <> '' OR newspaper = ?) AS fetched
			 FROM articles
			 WHERE newspaper = ?
			 AND url IN (SELECT value FROM json_each(?))`,
		)
		.bind(feedSources.damoang, newspaper, JSON.stringify(urls))
		.all<{ url: string; fetched: number }>();
	return new Map(results.map((row) => [row.url, Boolean(row.fetched)]));
}

export async function getAllArticlesForFeed(
	db: D1Database,
	limit: number,
	source?: keyof typeof feedSources | "all",
): Promise<Article[]> {
	const query =
		source === "all"
			? db
					.prepare(
						"SELECT * FROM articles WHERE removed_at IS NULL ORDER BY julianday(published_at) DESC, id DESC LIMIT ?",
					)
					.bind(limit)
			: source
				? db
						.prepare(
							"SELECT * FROM articles WHERE removed_at IS NULL AND newspaper = ? ORDER BY julianday(published_at) DESC, id DESC LIMIT ?",
						)
						.bind(feedSources[source], limit)
				: db
						.prepare(
							`SELECT * FROM articles WHERE removed_at IS NULL
							 AND newspaper IN (SELECT value FROM json_each(?))
							 ORDER BY julianday(published_at) DESC, id DESC LIMIT ?`,
						)
						.bind(JSON.stringify(Object.values(newspaperSources)), limit);
	return (await query.all<Article>()).results;
}

/**
 * Marks articles as removed if they no longer appear in the scraper's active URL list.
 * Only checks articles published within the last day to avoid marking
 * articles that have simply aged off the listing page.
 * Also clears removed_at for articles that have reappeared in the active list.
 */
async function markRemovedArticles(
	db: D1Database,
	newspaper: string,
	activeUrls: string[],
	incomplete: boolean,
): Promise<{ removed: number; restored: number }> {
	const now = toKstIso(new Date());
	const cutoffDate = toKstIso(new Date(Date.now() - 86_400_000));
	// One bound value for the whole listing: D1 allows 100 bound parameters per query
	const activeUrlsJson = JSON.stringify(activeUrls);

	const removeResult = incomplete
		? null
		: await db
				.prepare(
					`UPDATE articles
			 SET removed_at = ?
			 WHERE newspaper = ?
			   AND julianday(published_at) >= julianday(?)
			   AND url NOT IN (SELECT value FROM json_each(?))
			   AND removed_at IS NULL`,
				)
				.bind(now, newspaper, cutoffDate, activeUrlsJson)
				.run();

	const restoreResult = await db
		.prepare(
			`UPDATE articles
			 SET removed_at = NULL
			 WHERE newspaper = ?
			   AND url IN (SELECT value FROM json_each(?))
			   AND removed_at IS NOT NULL`,
		)
		.bind(newspaper, activeUrlsJson)
		.run();

	return {
		removed: removeResult?.meta.changes ?? 0,
		restored: restoreResult.meta.changes ?? 0,
	};
}

/** Marks Google News copies of any age as removed once the publisher's own row is in the feed. */
async function removeFallbackCopies(db: D1Database, newspaper: string): Promise<number> {
	// "0" follows "/", so the range is the URL prefix. The unary plus keeps SQLite on the
	// URL index, so newspapers without copies do not read their whole history every hour.
	const { results: wrapped } = await db
		.prepare(
			`SELECT id, title FROM articles
			 WHERE url >= 'https://news.google.com/' AND url < 'https://news.google.com0'
			   AND +newspaper = ? AND removed_at IS NULL`,
		)
		.bind(newspaper)
		.all<{ id: number; title: string }>();
	if (wrapped.length === 0) return 0;

	const { results: visible } = await db
		.prepare(
			`SELECT id, title FROM articles WHERE newspaper = ?1 AND removed_at IS NULL
			 UNION ALL
			 SELECT articles.id, aliases.title FROM article_title_aliases AS aliases
			 JOIN articles ON articles.id = aliases.article_id
			 WHERE articles.newspaper = ?1 AND articles.removed_at IS NULL`,
		)
		.bind(newspaper)
		.all<{ id: number; title: string }>();
	const wrappedIds = new Set(wrapped.map((row) => row.id));
	const published = new Set(
		visible
			.filter((row) => !wrappedIds.has(row.id))
			.flatMap(({ title }) => storedTitleKeys(title, newspaper)),
	);
	const copies = wrapped.filter(({ title }) =>
		storedTitleKeys(title, newspaper).some((key) => published.has(key)),
	);
	if (copies.length === 0) return 0;

	const { meta } = await db
		.prepare(
			"UPDATE articles SET removed_at = ? WHERE id IN (SELECT value FROM json_each(?)) AND removed_at IS NULL",
		)
		.bind(toKstIso(new Date()), JSON.stringify(copies.map((row) => row.id)))
		.run();
	return meta.changes ?? 0;
}

/**
 * Stores a publisher listing and reconciles the stored articles with it.
 * An empty listing changes nothing.
 *
 * Not atomic: insertArticles commits before the removal steps run.
 * If one of them throws, inserted rows remain until the next cron tick.
 */
export async function applyScrapeResults(
	db: D1Database,
	newspaper: string,
	articles: ScrapedArticle[],
	incomplete = false,
): Promise<{ inserted: number; removed: number; restored: number }> {
	if (articles.length === 0) return { inserted: 0, removed: 0, restored: 0 };

	// Only a publisher listing can correct the headlines used to match fallback copies.
	const inserted = await insertArticles(db, newspaper, articles, newspaper === feedSources.chosun);
	const activeUrls = articles.map((a) => a.url);
	const { removed, restored } = await markRemovedArticles(db, newspaper, activeUrls, incomplete);
	const copies = await removeFallbackCopies(db, newspaper);
	return { inserted, removed: removed + copies, restored };
}
