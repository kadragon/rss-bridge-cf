# Runbook

## Prerequisites

- Bun and Node.js (CI matches Workers Builds with Bun 1.4.4 and Node.js 24.22.1)
- Cloudflare CLI (pinned in devDependencies, run with `bun run cf`)
- Cloudflare account with D1 database provisioned (for production)

## Setup

```bash
git clone https://github.com/kadragon/rss-bridge-cf.git
cd rss-bridge-cf
bun install --frozen-lockfile
```

Local development needs no `.env`. The CLI reads `cloudflare.config.ts` and stores local D1 data under `.cloudflare/state`. Existing local Wrangler data stays in `.wrangler`.

## Development

Run `bun run db:migrate:local` and then `bun run dev`. Open `/api/feed/all` on the printed URL (default `http://localhost:8787`). A fresh local database returns an empty channel until articles are collected.

Set `ALLOWED_ORIGIN` in `.dev.vars` to restrict local browser access. In development, the plugin uses a secret binding to read this optional value. Its missing-secret warning is expected when testing unrestricted access. Production builds omit this local binding.

Use `bun run build` to build with Vite. CI runs `bun run deploy --dry-run` to apply local migrations and check the Worker bundle and bindings without uploading.

## Test

Run `bun run test` for the Vitest suite or `bun run test test/routes/feed.test.ts` for the RSS routes. Use `bun run test:watch` during development. The D1 tests use Wrangler’s `getPlatformProxy` with `wrangler.toml` to create a temporary database.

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

Run `bun run db:migrate:local` to apply migrations locally. The CLI requires the database ID from `worker.env.DB`.

```bash
bun run cf d1 raw 50920e3e-2d3f-47b5-a118-04055e9ea8c3 --local --sql "SELECT * FROM articles LIMIT 5"
```

For an approved production schema change, run `bun run cf d1 migrations apply 50920e3e-2d3f-47b5-a118-04055e9ea8c3` separately. Omitting `--local` targets the remote database.

Migration files live in `migrations/`. Never edit existing migration files — add new ones.

## Deploy

```bash
bun run deploy
```

Workers Builds leaves the build command empty and runs this deploy command on pushes to `main`. It runs the local D1 migration command and deploys the `rss-bridge-cf` Worker with smart placement. The deployment does not apply remote schema changes.

Before merging a Worker rename, rename the existing Worker in Cloudflare and confirm its ID and Git connection are unchanged. Match the name in `cloudflare.config.ts` to the connected Worker. Creating a second collector would duplicate the hourly job and leave dashboard settings behind. Verify the combined feed at the new address before merging and check Workers Builds after deployment.

Production cron runs hourly: `0 * * * *` (configured in `cloudflare.config.ts`).

## Common Failures

### TypeScript: "Cannot find name 'Buffer'"

**Cause:** `Buffer` is a Node.js API, not available in CF Workers runtime.
**Fix:** Use `TextEncoder` / `TextDecoder` instead.

### Local D1 error "D1_ERROR: no such table"

**Cause:** Migrations haven't been applied to the local D1.
**Fix:** `bun run db:migrate:local`

### Scraper returns 403/blocking response

**Cause:** The newspaper site is blocking the User-Agent or rate-limiting.
**Fix:** Check `DEFAULT_HEADERS` in `src/scrapers/base.ts`. Retry logic is built into `fetchWithRetry`.

### Biome pre-commit hook fails

**Cause:** Biome found lint errors or formatting issues.
**Fix:** Run `bun run lint:fix` and `bun run format`, then re-stage.

## Production checks

The only required binding is `DB`, configured in `cloudflare.config.ts` for `opinion-parser-db`. The scheduled handler is the only collection entry point. Optional `ALLOWED_ORIGIN` restricts cross-origin feed access for browser readers. Check the Workers Builds result on the merged commit, then confirm that `/` redirects to `/api/feed/all` and that each feed returns RSS XML. A subscription request must never start a scrape.
