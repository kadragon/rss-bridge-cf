# Conventions

## Naming

| Element                 | Pattern                               | Example                              |
| ----------------------- | ------------------------------------- | ------------------------------------ |
| Files (Workers)         | `camelCase.ts`                        | `repository.ts`, `handler.ts`        |
| Functions               | `camelCase`                           | `insertArticles`, `fetchWithRetry`   |
| Types/Interfaces        | `PascalCase`                          | `ScrapedArticle`, `NewspaperScraper` |
| D1 tables/columns       | `snake_case`                          | `articles`, `published_at`           |
| Env bindings (wrangler) | `SCREAMING_SNAKE_CASE`                | `DB`                                 |
| Migration files         | `NNNN_description.sql`                | `0003_add_content_column.sql`        |
| Test files              | Mirror `src/` path, `.test.ts` suffix | `test/scrapers/hani.test.ts`         |

## Date/Time (Critical)

Store dates in D1 as KST (+09:00). Format publication dates as RFC 822 dates when rendering RSS.

**Always use:**

```ts
import { toKstIso, parseDate } from "../scrapers/base";

// Current time in KST
const now = toKstIso(new Date());

// Parse an arbitrary date string → KST
const kst = parseDate("2026-03-14 09:00");
```

**Never use:**

```ts
new Date().toISOString()    // Returns UTC — wrong timezone
new Date().toLocaleString() // Locale-dependent — unpredictable
```

## D1 Queries

All SQL is in `src/db/repository.ts` — see Architecture docs for why.

**Correct (parameterized):**

```ts
db.prepare("SELECT * FROM articles WHERE newspaper = ?").bind(newspaper).first()
```

**Wrong (string interpolation — never do this):**

```ts
db.prepare(`SELECT * FROM articles WHERE newspaper = '${newspaper}'`)  // SQL injection
```

## Error Handling

- Return RSS XML for feed requests and 404 for unknown sources.
- Scrapers use `fetchWithRetry` (2 retries, exponential backoff) — let it throw on final failure; `cron/handler.ts` catches and logs
- Parser functions return `ScrapedArticle[]` or empty array on parse failure — never throw from a parser
- Never silently swallow errors: log or propagate

## Cloudflare Workers Specifics

- **No `Buffer`** — use `TextEncoder` / `TextDecoder`
- **No `setTimeout` for delays** — use `await new Promise(r => setTimeout(r, ms))` only in Workers (available via CF runtime, not Node)
- **`ctx.waitUntil()`** — for background work after response is sent (used in cron handler)
- **Environment bindings** are on `env` object, not `process.env`

## Commit Format

```
[TYPE] description
```

Types: `FEAT` · `FIX` · `REFACTOR` · `DOCS` · `CONSTRAINT` · `HARNESS` · `PLAN` · `OPS`

One logical change per commit. All checks green before committing.

## Adding a Newspaper

1. Implement `NewspaperScraper` in `src/scrapers/{paper}.ts`. Set `origin` to the origin of its article pages, which may differ from the feed host. Previews are fetched only from there.
2. Register the scraper in `src/scrapers/index.ts`.
3. Map its feed key to the stored newspaper name in `src/feeds.ts`.
4. Add listing fixtures and tests in `test/scrapers/{paper}.test.ts` and verify the subscription.
