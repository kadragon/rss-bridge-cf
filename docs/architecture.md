# RSS Bridge CF architecture

The Worker exposes RSS over HTTP and collects articles on an hourly schedule. Both entry points use the same D1 binding, `DB`.

## HTTP requests

`src/index.ts` redirects `GET /` to `/api/feed/all` and mounts `src/routes/feed.ts` at `/api/feed`. A subscription request makes a bounded read from D1. It never contacts a publisher or triggers collection.

| Path                | Selection                                       |
| ------------------- | ----------------------------------------------- |
| `/api/feed/all`     | Latest 50 articles across all sources           |
| `/api/feed/:source` | Latest 50 articles from a key in `src/feeds.ts` |
| `/api/feed`         | Original newspaper-only subscription            |

Unknown sources return 404. The renderer escapes XML, formats publication times for RSS 2.0 and sets a five-minute cache lifetime.

## Scheduled collection

`src/cron/handler.ts` runs the collectors independently with `Promise.allSettled`. After logging each result and the total, the scheduled run fails if no job completed with at least one parsed article. This includes a mix of errors and empty lists. A single nonempty listing, including a fallback, is enough even if every article was already stored.

The current sources include snapshots of recent articles that still list older entries during quiet hours. Individual sources can legitimately return empty lists. An entire run without entries is unexpected. Revisit this rule if all sources switch to returning only new items.

- `src/scrapers/index.ts` registers newspaper scrapers. Each returns `ScrapedArticle[]` from the listing. The cron job passes the scraper's `name` to the repository, which stores it with every article. RSS listings are read through `src/parsers/rss.ts`. The repository marks missing recent entries as removed and restores entries that reappear. An empty listing skips removal. When Chosun or Hani skips unreadable rows, the collector still stores and restores valid articles but leaves missing URLs visible. When a scraper with a `scrapeFallback()` listing fails, that listing only adds articles whose title is not stored yet. Chosun corrections retain the old headline in `article_title_aliases`. Both fallback insertion and copy removal match current and previous headlines, including legacy publisher suffixes. It never marks or restores articles. After a later publisher listing succeeds, the repository marks Google News copies of stored publisher articles as removed, whatever their age.
- `src/scrapers/damoang.ts` uses `src/parsers/damoang.ts` to read public list and detail responses. It checks stored text before fetching up to 12 details with concurrency three. The official feed supplies titles and links when the listing is unavailable.
- `src/scrapers/public.ts` registers the policy research and court listings through `getPublicScrapers()`. The cron job only inserts what they return. It never fetches previews for them or marks articles as removed.
- `src/db/repository.ts` owns all D1 queries. It binds parameters, deduplicates by article URL and fills missing summaries. Existing bookmark and content cache data remain in D1 without public routes.

## Runtime boundaries

Use Web Standard APIs in the Worker. Keep parsing independent of network and database access. Store dates in KST with the helpers in `src/scrapers/base.ts`. Only the RSS serializer formats dates for publication.
