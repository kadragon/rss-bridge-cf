export interface Env {
	DB: D1Database;
	ALLOWED_ORIGIN?: string;
}

/** What a feed shows of a stored article. */
export interface Article {
	newspaper: string;
	title: string;
	url: string;
	summary: string | null;
	published_at: string;
}
