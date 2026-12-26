# RSS Bridge CF Agent Rules

A Cloudflare Worker (Hono + D1) that collects Korean newspaper opinion columns and Damoang News hourly and serves RSS feeds from storage.

## Docs Index (read on demand)

| File                    | When to read                                                          |
| ----------------------- | --------------------------------------------------------------------- |
| `docs/architecture.md`  | Before adding modules, routes, scrapers, or changing layer boundaries |
| `docs/conventions.md`   | Before writing new code — naming, dates, queries, error handling      |
| `docs/workflows.md`     | When starting any implementation cycle                                |
| `docs/delegation.md`    | Before delegating to sub-agents                                       |
| `docs/eval-criteria.md` | When evaluating completed features                                    |
| `docs/runbook.md`       | For build, test, deploy commands and troubleshooting                  |

## Golden Principles

Lefthook and CI enforce principles 1–3. Review checks principles 4 and 5.

1. **No Node.js/DOM APIs in Workers code** — The CF Workers runtime has no `document`, `window`, `Buffer`, `fs`, `process`, `require`, or Node `crypto`. Use only Web Standard APIs (`fetch`, `URL`, `TextDecoder`, `crypto.subtle`). `bun run lint` rejects Node modules, `Buffer`, `process` and `require` in `src/`; `bun run typecheck` rejects DOM globals but not Node APIs, because a dev dependency pulls in Node types.

2. **All D1 queries through `src/db/repository.ts`** — No raw D1 calls in routes, parsers, scrapers, or cron. Routes call repository functions; cron calls repository functions. The repository is the sole DB layer. Verify: `bun run check:boundaries`.

3. **KST timestamps everywhere** — All date strings stored in D1 and returned by the API use KST ISO 8601 format (`2026-03-14T09:00:00+09:00`). Use `toKstIso()` or `parseDate()` from `src/scrapers/base.ts`. Never call `new Date().toISOString()` directly — it returns UTC. Verify: `bun run check:boundaries`.

4. **Parameterized D1 queries only** — All SQL uses `?` placeholders bound via `.bind(...)`. No string interpolation or concatenation in SQL. Verify: scan `src/db/repository.ts` for template literals containing SQL keywords.

5. **HTML sanitization must strip iteratively** — `stripHtmlTags` in `src/scrapers/base.ts` loops until the output is stable, then drops leftover angle brackets. Use it for text taken from publisher HTML and never replace it with a single-pass strip.

## Delegation (Hard Stop)

Read `docs/delegation.md` for full routing table. Summary of mandatory gates:

| Trigger (objective)                   | Gate                             |
| ------------------------------------- | -------------------------------- |
| Change touches ≥3 directories         | Architecture analysis — blocking |
| Any migration file change             | Migration analysis — blocking    |
| Same product-code failure persists x2 | Deep investigation — blocking    |

## Working with Existing Code

- **Adding a newspaper scraper:** implement `NewspaperScraper` in `src/scrapers/`, register it in `src/scrapers/index.ts` and add its feed key in `src/feeds.ts`.
- **DB schema changes:** create a new migration file in `migrations/` (`bun run db:migrate:local`). Never edit existing migration files.
- **Worker configuration:** Use `cloudflare.config.ts` for development and deployment. Run the pinned CLI with `bun run cf`. D1 tests still use Wrangler’s `getPlatformProxy`.
- **Wrangler config** (`wrangler.toml`) and lock files (`bun.lock`) are protected — the PreToolUse hook blocks edits.
- **Tests** live in `test/` mirroring `src/` structure. Use `@cloudflare/vitest-pool-workers` for Workers environment tests.

## Context Management

On multi-session work: write `handoff-{feature}.md` at the **start** (when context is fresh), not when degraded. Delete when feature is complete. Prefer context reset over compaction when context fills on large tasks.

## Language Policy

- Code, commits, docs: English
- User communication: Korean
