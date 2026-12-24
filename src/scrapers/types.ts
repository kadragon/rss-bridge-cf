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
}
