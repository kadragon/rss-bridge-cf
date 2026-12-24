export interface ScrapedArticle {
	newspaper: string;
	title: string;
	url: string;
	summary: string | null;
	published_at: string;
	image_url: string | null;
}

export interface SourceScraper {
	readonly name: string;
	scrape(): Promise<ScrapedArticle[]>;
}

export interface NewspaperScraper extends SourceScraper {
	/** Exact origin of the article pages that previews may be fetched from. */
	readonly origin: string;
	/**
	 * Secondary listing to read when `scrape()` throws. Its URLs may differ from the
	 * publisher's, so it only adds articles and never decides which ones were removed.
	 */
	scrapeFallback?(): Promise<ScrapedArticle[]>;
}
