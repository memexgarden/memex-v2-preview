import type { E2EConfig } from 'e2e'
import { web } from '@e2e-dev/web'
import { extensionChrome } from './extension/chrome-provider.ts'
import { resolveExtensionNamespace } from './extension/namespace.ts'

/**
 * Black-box scenarios for the Memex browser extension: a headless Chrome for
 * Testing with the namespace's extension build installed, attached to by the
 * e2e engine over CDP. Run with `pnpm run test:e2e:extension`, which
 * provisions the namespace (backend, web app, extension build) first and
 * runs this config once per profile mode (E2E_EXTENSION_PROFILE).
 * See .cache/e2e-round/HARNESS-EXTENSION.md.
 */
const namespace = resolveExtensionNamespace()

export default {
    // Relative to this file's directory, the runner's root. The folder names
    // the state a scenario starts from: a newly installed extension, or the
    // run's shared profile where the extension stays signed in.
    tests: [
        namespace.profileMode === 'fresh'
            ? 'scenarios/extension/fresh-install/**/*.e2e.ts'
            : 'scenarios/extension/signed-in/**/*.e2e.ts',
    ],
    targets: [
        {
            name: 'extension',
            engine: web({ browser: extensionChrome(namespace) }),
            // The instance's own origin: the web app, its API and discovery.
            app: { url: namespace.serverOrigin },
        },
    ],
    // A profile holds one browser, so one worker per profile. run.ts splits
    // the signed-in suite into shards (`--shard`), each with its own profile.
    workers: 1,
    retries: 0,
    timeout: 120_000,
    output:
        process.env.E2E_OUTPUT ??
        `.artifacts/extension-${namespace.name}-${namespace.profileName}`,
    reporters: ['list', 'junit', 'markdown'],
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
} satisfies E2EConfig
