# Server layout

How the server workspace (`server/src`) and the provider runtime
(`server/services/railway/provider-runtime/src`) follow the file layout and role
naming rules of [code architecture](../code-architecture.md). The options that
make this possible are in `lint.project.json`. Each entry has its reason here,
also the entries for the client.

Every source file lives in `src/features/<feature>/<role>/`. A file that is not
a class of the role (a helper, a type or a plain function) goes in `utils/`. A
file in `services/`, `storage/` or `logic/` holds one class and is named for it.

## Where Memex code lives

- `features/core/live/`: the composition roots of the backend. They construct
  Services, Storage and Logic across features (`backend-services.ts`,
  `backend-storage.ts`, the workflows, the per-request setup). Listed in
  `compositionFiles`.
- `features/core/handlers/`: the handler contracts (`types.ts`, option types,
  the service authentication of agent and worker functions).
- `features/core/tests/`: the test composition roots and shared fixtures. They
  build Services, Storage and workflows for tests. Only `setup.ts` is listed in
  `compositionFiles`. Lint reads each `test-*.ts` file as test support code,
  which the architecture rules skip.
- `features/cloud-functions/utils/`: the registry of cloud functions. The
  internal invoke helper is `features/core/utils/internal-function-invocation.ts`.
  The generated options
  (`scripts/build-tools/generate-self-hosted-function-options.mjs` writes
  `generated-options.ts`) and the direct invoke helper are in `features/core/live/`.
- `features/background-workers/workers/`: the background worker runtime, its
  registry and `runners/`. `dependencies.ts` and `runners/` build per-worker
  dependencies and are listed in `compositionFiles`.
- `features/media-transcription/workers/`: the transcription worker process.
- `features/self-hosting/runtime/`: the process modules of the self-hosted
  server (see the role `runtime` below).
- The handlers of a function are in `features/<feature>/handlers/`. The
  `function-routes.json` of the feature names them.

## Other composition files (`compositionFiles`)

- `features/background-workers/workers/runtime-dependencies.ts`: builds what the
  worker runtime itself uses. The Sentry service and the quota Logic load on
  their first use.
- `features/background-workers/workers/pdf-document-renderer.ts`: the entry of
  the PDF renderer process. It cannot use the instances of its parent, so it
  constructs its own PDF Service.
- `features/app-runtime/` (client): the views, page capabilities and overlay
  registry that join the UI of many features for the web app and the page
  runtimes.
- `features/in-page-ui/ui/root.tsx` (client): the root of the in-page UI. It
  joins the providers and surfaces of many features in one shadow root.
- `features/in-page-ui/ui/sidebar/sidebar-surfaces.tsx` and
  `dashboard-surface.tsx` (client): place the surfaces of other features in the
  sidebar.

## Shared features (`sharedFeatures`)

Each one has no product decision of its own, and many features use it.

- `cancellation`: `LatestRequest`, which drops the result of an old request.
- `checkout-routing` and `kindle-import-routing`: the query parameters and the
  sign-in intent that pages of different features read and write.
- `icons`, `ui-theme` and `mobile-bottom-sheet`: parts of the interface that
  every surface uses.
- `image-support`: the permitted image hosts and the cached image component.
- `social-media`: helpers for posts and post videos of social networks.
- `ui-environment`: Services for the clipboard, browser files and the pointer.
- `web-extension-api` and `web-extension-rpc`: the browser API of the extension
  and the calls between its processes.

## Object storage and Storage contracts

- `coreServiceFeatures` lists `object-storage`. Storage and Service classes of
  many features write files through it, and it depends only on Core Services.
- `storageContracts` is `true`. A feature that reads the data of another feature
  outside a transaction selects the methods from the `<Name>StorageInterface` in
  the `types.ts` of the owner. The alternative was a copy of each query.

## Entry points (`srcRootFiles`)

Each entry point stays at the path that a deployment names, so no build or
launcher file changes.

- `runtime/self-hosted/index.ts`: the self-hosted server entry. Named by the
  launcher and by both esbuild entry lists.
- `runtime/background-workers/index.ts`: the background workers entry. Named by
  `railway:start:background-workers`, the esbuild entry lists and the launcher.
- `runtime/user-data-migration/index.ts`: the migration worker entry. Named by
  `railway:start:user-data-migration-worker`.
- `server.ts` (provider runtime): the entry of the provider runtime service.
  Named by `start`, `railway:start:provider-runtime`, the esbuild entry lists and
  the staging component hash.

## Extra roles (`rolesByFeature`)

- `search`: `indexing` and `extractors`. One module per content type for
  indexing (`indexing/handlers/<type>.ts` and the shared chunk builders) and
  for extraction (`extractors/types/<type>.ts` and a registry). They are a
  plugin set per content type, 68 files, so a flat `utils/` would hide the
  structure.
- `self-hosting`: `runtime`. The process modules of the self-hosted Node server:
  request routing, admin, setup, pairing, backup, diagnostics, release, static
  web, viewer proxy and the idle waker. They are factories (`createXRuntime`).
  They are not cloud function handlers (no `function-routes.json` entry) and
  not Service, Storage or Logic classes.
- `provider-adapters` and `subscription-auth`: `adapters`. One adapter per
  external provider CLI or protocol (ACP, Codex app server, Claude Code, Muse,
  the login bridges). Each wraps a vendor process. Their contracts
  (`ProviderProcessAdapter`, `ProviderProtocolSession`) are not
  `<Name>ServiceInterface`, so they are not Services.
- `auto-tagging`, `linkedIn`, `reddit`, `tiktok`, `twitter` and `youtube`:
  `testing`. Each directory holds a recorded fixture loader (`fixtures.ts` or
  `test-ai-prompt-rules.ts`) beside the JSON, HTML or media it reads. Only tests
  import it, and the loader and its data stay together. A `testing/` directory
  that holds only data in another feature needs no entry, because lint reads
  source files only.

## Provider runtime features

The provider runtime follows the same layout with its own features:
`core` (environment, HTTP and request helpers), `provider-adapters`,
`subscription-auth`, `provider-execution`, `provider-models` and
`provider-state`. The service classes of subscription validation are one class
per file (`native-subscription-validation-service.ts`,
`kimi-subscription-validation-service.ts`).
