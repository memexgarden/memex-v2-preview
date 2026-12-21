# Changelog Agent Instructions

This folder is the source of truth for implementation changelogs. Use it to give agents context about recent intended behavior, test baselines, user-visible updates, and risky changes.

## Scope

- Applies to all files in `changelogs/`, including `changelogs/archive/`.
- Each changelog entry must be one JSON file.
- Keep active changelog files in `changelogs/`.
- Move changelog files older than 3 weeks into `changelogs/archive/`.

## File Naming

- Use one file per change.
- Prefix filenames with the execution date so entries sort chronologically.
- Use lowercase snake case after the date.
- Use the `.json` extension.
- Format: `YYYY-MM-DD_short_change_name.json`
- Example: `2026-05-26_changing_embedding_models.json`

## Required JSON Shape

Write valid JSON with exactly these top-level fields unless extra fields are explicitly needed for automation:

```json
{
    "date": "2026-05-26",
    "files": [
        "backend/src/features/search/functions/process-content-embeddings.ts"
    ],
    "summary": "Brief summary of the change.",
    "breakingChanges": "Important APIs, assumptions, data contracts, or processing flows that changed. Use an empty string when there are none.",
    "userFacingImprovements": "Description of improvements users will notice. Use an empty string when there are none.",
    "refactors": "Description of code cleanup or refactors included. Use an empty string when there are none."
}
```

## Field Guidance

- `date`: Execution date in `YYYY-MM-DD` format.
- `files`: List of touched repo-relative file paths. Include production files, tests, migrations, scripts, and docs that are part of the change.
- `summary`: One or two sentences explaining what changed and why.
- `breakingChanges`: Call out changed APIs, renamed functions, changed request or response shapes, schema changes, migration effects, changed background processing flows, altered test fixtures, and changed baseline behavior that future test fixes should preserve.
- `userFacingImprovements`: Describe what users, admins, or support staff will notice. If the change is internal only, use an empty string.
- `refactors`: Mention cleanup, file moves, decomposition, naming changes, dependency changes, or behavior-preserving rewrites. If none, use an empty string.

## Writing Rules

- JSON must parse without comments or trailing commas.
- Prefer concise, concrete language over release-note polish.
- Treat changelogs as agent context first and marketing copy second.
- Preserve the intended behavior baseline. If tests changed because product behavior changed, state the new correct behavior explicitly in `breakingChanges` or `summary`.
- Do not include secrets, private tokens, raw user data, or large pasted logs.
- Do not mix unrelated changes in one file. Create separate changelog files for unrelated feature, bugfix, migration, or refactor work.

## Archive Policy

- Before adding a new changelog, check active files in `changelogs/`.
- Move files whose `date` is older than 21 days from the current execution date into `changelogs/archive/`.
- Do not rewrite archived changelog content unless correcting invalid JSON or a factual error.
- Keep archived filenames unchanged.
