# Seeded test accounts

When `STRIPE_SECRET_KEY` and `OPENROUTER_API_KEY` are present in
`provider-keys.env`, `e2e:ns up` seeds a small set of reusable accounts once
per namespace (`testing/e2e/seed-catalog.json` via
`testing/e2e/scripts/seed-namespace.mjs`), saving real public pages through the
app's own APIs and writing credentials and IDs to `.cache/e2e/<ns>/seed.json`
(mode `0600`). Subsequent `up` runs skip seeding once the catalog hash matches.

- Seed an already-running namespace (e.g. after adding `provider-keys.env`):
  `pnpm run e2e:ns seed <ns>`
- Recreate all seeded accounts from scratch:
  `pnpm run e2e:ns seed <ns> --reseed` (or `e2e:ns up <ns> --reseed`)
- Skip seeding during `up`: `pnpm run e2e:ns up <ns> --no-seed`
- `up` and `seed` seed every preset, including those marked `"lazy": true`
  (such as `libraryPdf` and `librarySixteen`), so no test spends its timeout
  on seeding. A preset missing from `seed.json` (for example after
  `up --no-seed`) still seeds on first use under `.cache/e2e/<ns>/seed.lock`.

## Shared seeded data (macOS)

After the first seeding, `up` saves the namespace's data in
`.cache/e2e-seeded/<key>` of the primary checkout. New namespaces of all
worktrees start from an APFS clone of it, so they skip migrations and seeding
and use disk space only for what they change.

- `up` saves the data after all pages are summarized and embedded, so a
  namespace does not pay for that again. When that fails, for example because
  the OpenRouter account has no credits, `up` prints why and saves nothing.
- The key covers `server/database`, the program versions, the preparation
  script, the seed catalog and the Stripe test account. A change to one of them
  makes new data. Data older than 7 days is deleted, because the seeded pages
  are live pages.
- The key does not cover product code. After a change to how pages are saved or
  indexed, run `pnpm run e2e:ns up <ns> --port-offset <N> --reseed` on a new
  namespace: it seeds with the current code and replaces the saved data.
- Namespaces from the same data have the same local credentials and seeded
  accounts. The saved data has no provider keys.

Measured 2026-12-22 on a 12-core Mac, disk space that only this namespace uses
(`du` also counts the shared blocks and shows about 0.4 GB):

| Namespace           | Before | After | `up` before | `up` after |
| ------------------- | ------ | ----- | ----------- | ---------- |
| New, from the copy  | 340 MB | 10 MB | 88 s        | 11 s       |
| After 16 scenarios  | -      | 40 MB | -           | -          |
| First, makes a copy | 340 MB | 30 MB | 88 s        | 126 s      |

The first namespace also waits until all pages are processed, which is not in
its time above. The copy itself takes about 180 MB, once for all worktrees.
