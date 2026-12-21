# Memex provider runtime

This service launches provider CLIs, checkpoints their native homes, and
records normalized events. The CLIs run their own agent and tool loops.

When a chat has no native session, the runtime can start a session with its
saved turns. When a restart has no checkpoint, the runtime sends the turns
before the restart point to the new session.

## Required environment

- `PROVIDER_RUNTIME_INTERNAL_TOKEN`
- `PROVIDER_RUNTIME_ENCRYPTION_KEY`
- `PROVIDER_RUNTIME_AUTH_ROOT`
- `MEMEX_API_URL`
- `MEMEX_ANON_KEY`
- `MEMEX_SERVICE_ROLE_KEY` (or a supported service-role alias)
- `MEMEX_AUTH_KEY`, whose hash `memex-auth` lists under `memex_provider` in
  `MEMEX_AUTH_CALLER_HASHES`

Optional configuration includes `PORT` (default `8084`),
`PROVIDER_RUNTIME_ALLOWED_ORIGIN` and `MEMEX_CORS_ALLOWED_ORIGINS` (browser
origins allowed besides `MEMEX_PUBLIC_ORIGIN`), the provider command overrides
(`PROVIDER_RUNTIME_CODEX_COMMAND`, `PROVIDER_RUNTIME_CLAUDE_COMMAND`,
`PROVIDER_RUNTIME_GROK_COMMAND`, `PROVIDER_RUNTIME_MUSE_COMMAND`,
`PROVIDER_RUNTIME_KIMI_COMMAND`, and `PROVIDER_RUNTIME_QWEN_COMMAND`), and the
workspace root. The Railway deployment installs pinned versions of Codex,
Claude Code, Grok Build, Muse Code, Kimi Code, and Qwen Code. The OpenRouter
adapter uses the Codex CLI. The service starts each execution as a child
process with its provider credential and an allowlisted set of host environment
variables.

Each execution restores its provider-native home into a temporary directory and
creates a separate temporary workspace. After the turn finishes, the runtime
checkpoints the native home to storage and removes both directories. There is no
nested Docker requirement.

## HTTP control plane

- `GET /health`
- `GET /connections`
- `POST /connections/api-key`
- `POST /connections/subscription/start`
- `GET /connections/subscription/:ceremonyId` (JSON or NDJSON by `Accept`)
- `POST /connections/subscription/:ceremonyId/code` (Claude authorization code)
- `POST /connections/subscription/:ceremonyId/cancel`
- `GET /connections/:connectionId`
- `POST /connections/:connectionId/validate`
- `GET /connections/:connectionId/models`
- `POST /connections/:connectionId/models/refresh`
- `DELETE /connections/:connectionId`
- `GET|PUT /preferences/:taskKind`
- `GET /preferences/:taskKind/selection`
- `POST /executions`
- `GET /executions/:executionId`
- `GET /executions/:executionId/stream?after=<sequence>`
- `POST /executions/:executionId/approvals/:approvalId/decision`
- `POST /executions/:executionId/steer`
- `POST /executions/:executionId/cancel`

Execution streams contain canonical `AiExecutionEvent` NDJSON records. A new
turn contains only its new input; the selected provider's restored native
session remains authoritative for model context.

## Runtime monitoring

Watch execution completion rate, checkpoint failures, and the counts of `authentication_required`,
`session_unrecoverable`, and `outcome_unknown` terminal events, grouped by
provider and authentication mode. A healthy run has a contiguous normalized
event sequence, a terminal event, and a persisted native-session checkpoint.

Investigate elevated failures using the execution journal and connection status.
Stored thread history and event journals remain available independently of the
execution runtime.
