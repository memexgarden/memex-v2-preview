# Optional features

Run `pnpm run feature:list`. Fetch the template remote if the recorded commit
is missing. Use `sync-template` first for newer versions. Read
`optional-features/<name>/` at that commit. Explain schema changes and
dependencies. Get approval first.

- `file-storage` adds a private PostgreSQL table and authenticated routes
  for UTF-8 text. Limits default to 10 MB
  per file and 100 MB per user (`APP_FILE_QUOTA_BYTES`). Migrate before
  startup. Grant the runtime login select, insert, update and delete on
  `private_file`.
- `image-validation` adds storage and Sharp for JPEG, PNG, GIF and WebP.
- `pdf-validation` adds storage and MuPDF. Explain AGPL and commercial
  licensing first. Both decoders need Node to launch compiled child scripts
  under the same user with an empty environment. Neither detects malware.
- `error-counts` adds `pnpm --filter server errors:history counts` for
  local severity and source totals. No outside service receives them.

In a clean checkout run `pnpm run feature:add <name>` per feature or
`pnpm run feature:update` for all installed features. The Swamp workflow
`optional-feature` runs the same commands with action and name inputs. Compare installed and target sources on conflict.
Preserve project edits and applied migrations. Review new files, diff and
`installed-features.json` together before committing. Run `pnpm run test:feature`
with added client `src/features/core/tests/` paths and `pnpm run check`.
Installation skips migration and deployment.
