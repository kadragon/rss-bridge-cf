export interface ScrapedArticle {
	title: string;
	url: string;
	summary: string | null;
	published_at: string;
}

export interface SourceScraper {
	/** Stored with every article that the scraper returns. */
	readonly name: string;
	scrape(): Promise<ScrapedArticle[]>;
}

export interface NewspaperScraper extends SourceScraper {
	/** Exact origin of the article pages that previews may be fetched from. */
	readonly origin: string;
	/** The last listing skipped unreadable rows, so missing URLs cannot imply removal. */
	readonly incomplete?: boolean;
	/**
	 * Secondary listing to read when `scrape()` throws. Its URLs may differ from the
	 * publisher's, so it only adds articles and never decides which ones were removed.
	 */
	scrapeFallback?(): Promise<ScrapedArticle[]>;
}
