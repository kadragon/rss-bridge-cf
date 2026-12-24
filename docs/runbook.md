# Runbook

## Prerequisites

- Bun 1.x (`bun --version`)
- Wrangler 4 (installed via devDependencies — use `bun run wrangler`)
- Cloudflare account with D1 database provisioned (for production)

## Setup

```bash
git clone https://github.com/kadragon/rss-bridge-cf.git
cd rss-bridge-cf
bun install
```

No `.env` needed for local development — Wrangler uses local D1 and the bindings in `wrangler.toml`.

## Development

Apply the local migrations below and run `bun run dev`. Open `http://localhost:8787/api/feed/all` for the combined RSS. A fresh local database returns an empty channel until articles are collected.

Use `bun run wrangler deploy --dry-run` to check the Worker bundle and its D1 binding.

## Test

Run `bun run test` for the Vitest suite or `bun run test test/routes/feed.test.ts` for the RSS routes. Use `bun run test:watch` during development.

## Lint & Type Check

| Command                    | Purpose                         |
| -------------------------- | ------------------------------- |
| `bun run lint`             | Biome lint check                |
| `bun run lint:fix`         | Biome lint with auto-fix        |
| `bun run format`           | Biome format                    |
| `bun run typecheck`        | TypeScript type check (Workers) |
| `bun run check:boundaries` | D1 and KST boundary check       |

Pre-commit hook (lefthook) runs `biome check --write`, `tsc --noEmit` and `check:boundaries` automatically.

## Database (D1)

| Command                                                                                            | Purpose                        |
| -------------------------------------------------------------------------------------------------- | ------------------------------ |
| `bun run wrangler d1 migrations apply opinion-parser-db --local`                                   | Apply migrations locally       |
| `bun run wrangler d1 migrations apply opinion-parser-db --remote`                                  | Apply migrations to production |
| `bun run wrangler d1 execute opinion-parser-db --local --command="SELECT * FROM articles LIMIT 5"` | Run query locally              |

Migration files live in `migrations/`. Never edit existing migration files — add new ones.

## Deploy

```bash
bun run deploy
```

Workers Builds runs this command on pushes to `main`. It runs the local D1 migration command and deploys the `rss-bridge-cf` Worker with smart placement. The deployment does not apply remote schema changes.

Before merging a Worker rename, rename the existing Worker in Cloudflare and confirm its ID and Git connection are unchanged. Match the name in `wrangler.toml` to the connected Worker. Creating a second collector would duplicate the hourly job and leave dashboard settings behind. Verify the combined feed at the new address before merging and check Workers Builds after deployment.

Production cron runs hourly: `0 * * * *` (configured in `wrangler.toml`).

## Common Failures

### TypeScript: "Cannot find name 'Buffer'"

**Cause:** `Buffer` is a Node.js API, not available in CF Workers runtime.
**Fix:** Use `TextEncoder` / `TextDecoder` instead.

### Wrangler: "D1_ERROR: no such table"

**Cause:** Migrations haven't been applied to the local D1.
**Fix:** `bun run wrangler d1 migrations apply opinion-parser-db --local`

### Scraper returns 403/blocking response

**Cause:** The newspaper site is blocking the User-Agent or rate-limiting.
**Fix:** Check `DEFAULT_HEADERS` in `src/scrapers/base.ts`. Retry logic is built into `fetchWithRetry`.

### Biome pre-commit hook fails

**Cause:** Biome found lint errors or formatting issues.
**Fix:** Run `bun run lint:fix` and `bun run format`, then re-stage.

## Production checks

The only required binding is `DB`, configured in `wrangler.toml` for `opinion-parser-db`. The scheduled handler is the only collection entry point. Optional `ALLOWED_ORIGIN` restricts cross-origin feed access for browser readers. Check the Workers Builds result on the merged commit, then confirm that `/` redirects to `/api/feed/all` and that each feed returns RSS XML. A subscription request must never start a scrape.
