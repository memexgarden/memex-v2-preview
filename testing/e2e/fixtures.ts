/**
 * Project-owned E2E prerequisite fixture adapter.
 *
 * Scenarios call these helpers instead of importing application code or
 * calling backend routes. A rewrite of Memex updates only this file and the
 * `fixtures-*.ts` files it re-exports, so the
 * black-box scenarios stay decoupled from implementation details.
 *
 * Isolation: mutating tests get fresh accounts through the trusted Memex Auth
 * admin route of their namespace (optionally populated via `accounts.copy()`
 * from a seeded preset without re-fetching URLs); read-only tests can reuse
 * shared seeded accounts via `accounts.seeded()`. On disposable
 * `E2E_NAMESPACE` stacks, random test accounts are kept until the namespace is
 * destroyed (fixed-email accounts such as `E2E_ADMIN_EMAIL` and accounts on
 * external `E2E_BASE_URL` stacks are still deleted in teardown). No fixture
 * resets the database, so several runners can share one namespace and one
 * runner can use several workers.
 *
 * Setup never performs the action under test or creates its outcome. The
 * read-only probes below are post-action evidence only.
 */
import type { Browser, WebApp } from '@e2e-dev/web'
import { base } from './evidence.ts'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
    type BackendProbe,
    credentials,
    probe,
    request,
    requireOk,
    seededAccountIds,
    serviceHeaders,
    serviceRows,
    type Session,
    signedInSession,
    type TestAccount,
    userHeaders,
} from './fixtures-backend.ts'
import { backend as configuredBackend } from './project.ts'

export type { BackendProbe, TestAccount } from './fixtures-backend.ts'
export { serviceRows } from './fixtures-backend.ts'
export * from './fixtures-chat.ts'
export * from './fixtures-chat-cited-pdf.ts'
export * from './fixtures-connector.ts'
export * from './fixtures-storage.ts'

export interface CreateAccountOptions {
    /**
     * `'ready'` (default): onboarding is complete, so the account lands on
     * the dashboard. `'new'`: as right after sign-up, before onboarding.
     */
    state?: 'ready' | 'new'
    name?: string
    /**
     * A fixed address, for a role the namespace grants by email (such as
     * `E2E_ADMIN_EMAIL`, the instance admin). Only one test at a time may use it.
     */
    email?: string
}

/** What Memex Auth stores about an account. */
export interface StoredAccount {
    id: string
    email: string
    emailConfirmed: boolean
}

export type SeedPresetName =
    | 'empty'
    | 'library'
    | 'libraryTagged'
    | 'libraryFour'
    | 'singlePhoto'
    | 'otherReader'
    | 'cooking'
    | 'libraryPdf'
    | 'librarySixteen'

/** A page saved on a seeded account. */
export interface SeededPage extends SavedPage {
    /** The URL requested when seeding (kept when the server canonicalizes it). */
    requestedUrl: string
}

/** A tag created on a seeded account. */
export interface SeededTag extends PrerequisiteTag {
    contentIds: readonly string[]
}

/** A view created on a seeded account. */
export interface SeededView {
    id: string
    title: string
}

/** A note created on a seeded account. */
export interface SeededNote extends PrerequisiteNote {
    contentId: string
}

/**
 * A shared, read-only seeded account and its pre-built data for the namespace.
 * Never mutate this account in a test (no saves, deletes, edits, tags, views,
 * notes, settings changes or sign-out); use `accounts.copy()` or
 * `accounts.create()` for mutating tests.
 */
export interface SeededAccountData {
    account: TestAccount
    pages: readonly SeededPage[]
    tags: readonly SeededTag[]
    notes: readonly SeededNote[]
    views: readonly SeededView[]
    /** Looks up a seeded page by requested or canonical URL. */
    page(url: string): SeededPage
    /** Looks up a seeded tag by exact name. */
    tag(name: string): SeededTag
    /** Looks up a seeded view by exact title. */
    view(title: string): SeededView
}

export interface CopyAccountOptions extends CreateAccountOptions {
    /**
     * Subset (and oldest-to-newest order) of URLs to copy from the preset.
     * Omit to copy every page of the preset in its seeded order.
     */
    urls?: readonly string[]
    /**
     * Also copy the preset's tags and content-tag links for the copied pages.
     * Default: false.
     */
    includeTags?: boolean
}

/** A fresh account populated by copying rows from a seeded preset. */
export interface CopiedAccountData {
    account: TestAccount
    pages: readonly SeededPage[]
    tags: readonly PrerequisiteTag[]
    /** Looks up a copied page by requested or canonical URL. */
    page(url: string): SeededPage
    /** Looks up a copied tag by exact name. */
    tag(name: string): PrerequisiteTag
}

export interface Accounts {
    /** A new confirmed account (deleted after the test on shared stacks). */
    create(options?: CreateAccountOptions): Promise<TestAccount>
    /**
     * Returns a shared read-only seeded account for the namespace. Never mutate
     * it in a test.
     */
    seeded(preset: SeedPresetName): Promise<SeededAccountData>
    /**
     * Creates a fresh account and copies library rows (and optionally tags)
     * from a seeded preset without re-fetching URLs, then syncs Qdrant
     * `user_ids` through the application's sync worker.
     */
    copy(
        preset: SeedPresetName,
        options?: CopyAccountOptions,
    ): Promise<CopiedAccountData>
    /**
     * Credentials for an account that the test itself makes through the UI.
     */
    planned(name?: string): TestAccount
    /** Reads an account by email from Memex Auth, or null. */
    find(email: string): Promise<StoredAccount | null>
}

const cachedAuthStorageKeys = new Map<string, string>()
const accountsScheduledForDeletion = new WeakSet<TestAccount>()

function newAccount(name?: string): TestAccount {
    // A deliverable domain that Memex owns; the address never receives mail.
    const id = randomUUID().slice(0, 8)
    return {
        id: '',
        email: `e2e-${Date.now().toString(36)}-${id}@testing.memex.garden`,
        password: `E2e-${randomBytes(12).toString('base64url')}`,
        name: name ?? 'E2E Tester',
    }
}

function recordTiming(
    op: string,
    startedAt: number,
    detail?: Record<string, unknown>,
): void {
    const file = process.env.E2E_TIMING_LOG?.trim()
    if (!file) return
    const entry = {
        ts: Date.now(),
        op,
        ms: Math.round(performance.now() - startedAt),
        ...(detail ? { detail } : {}),
    }
    try {
        appendFileSync(file, `${JSON.stringify(entry)}\n`)
    } catch {
        // Timing log is diagnostic only.
    }
}

async function timeOp<T>(
    op: string,
    fn: () => Promise<T>,
    detail?: Record<string, unknown>,
): Promise<T> {
    if (!process.env.E2E_TIMING_LOG?.trim()) return fn()
    const startedAt = performance.now()
    try {
        return await fn()
    } finally {
        recordTiming(op, startedAt, detail)
    }
}

export async function markOnboardingComplete(
    account: TestAccount,
    session: Session,
): Promise<void> {
    const { publishableKey } = credentials()
    const headers = {
        'x-memex-key': publishableKey,
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
    }
    // The same calls the production worker makes for its daily account.
    await timeOp('createAccount.initializeUser', () =>
        requireOk('/api/v1/functions/initialize-user', {
            method: 'POST',
            headers,
            body: JSON.stringify({ userId: account.id }),
            operation: 'Test account initialization',
            timeoutMs: 120_000,
        }),
    )
    await timeOp('createAccount.completeOnboarding', () =>
        requireOk('/api/v1/functions/complete-onboarding', {
            method: 'POST',
            headers,
            body: '{}',
            operation: 'Test account onboarding completion',
        }),
    )
    const completedAt = new Date().toISOString()
    await timeOp('createAccount.patchProfile', () =>
        requireOk(
            `/api/v1/rest/user_profiles?id=eq.${encodeURIComponent(account.id)}`,
            {
                method: 'PATCH',
                headers: { ...serviceHeaders(), prefer: 'return=minimal' },
                body: JSON.stringify({
                    onboarding_path: {
                        version: 3,
                        status: 'in_progress',
                        questionnaire: {
                            features: [],
                            savingTargets: [],
                            integrations: [],
                            customIntegrationText: null,
                            goals: [],
                            customGoalText: null,
                        },
                        progress: {
                            questionnaire: completedAt,
                            onboarding_complete: completedAt,
                            pricing: completedAt,
                        },
                    },
                }),
                operation: 'Test account dashboard readiness',
            },
        ),
    )
}

export async function createAccount(
    options: CreateAccountOptions = {},
): Promise<TestAccount> {
    return timeOp(
        'createAccount',
        async () => {
            const account = newAccount(options.name)
            if (options.email) account.email = options.email
            const created = await timeOp('createAccount.adminCreateUser', () =>
                requireOk<{ id: string; email: string }>(
                    '/api/v1/auth/admin/users',
                    {
                        method: 'POST',
                        headers: serviceHeaders(),
                        body: JSON.stringify({
                            email: account.email,
                            password: account.password,
                            email_confirm: true,
                            app_metadata: { ui_e2e_managed: true },
                            user_metadata: {
                                ui_e2e_managed: true,
                                full_name: account.name,
                            },
                        }),
                        operation: 'Test account creation',
                    },
                ),
            )
            account.id = created.id
            if ((options.state ?? 'ready') === 'ready') {
                const session = await timeOp('createAccount.signInToken', () =>
                    signedInSession(account),
                )
                await markOnboardingComplete(account, session)
            }
            return account
        },
        { state: options.state ?? 'ready' },
    )
}

async function findAccount(email: string): Promise<StoredAccount | null> {
    const wanted = email.trim().toLowerCase()
    for (let page = 1; ; page += 1) {
        const body = await requireOk<{
            users: {
                id: string
                email: string
                email_confirmed_at?: string | null
            }[]
            total_pages: number
        }>(`/api/v1/auth/admin/users?page=${page}&per_page=1000`, {
            method: 'GET',
            headers: serviceHeaders(),
            operation: 'Account lookup',
        })
        const match = body.users.find(
            (user) => user.email?.toLowerCase() === wanted,
        )
        if (match) {
            return {
                id: match.id,
                email: match.email,
                emailConfirmed: typeof match.email_confirmed_at === 'string',
            }
        }
        if (page >= body.total_pages) return null
    }
}

async function deleteAccount(id: string): Promise<void> {
    await timeOp('deleteAccount', async () => {
        const result = await request(`/api/v1/auth/admin/users/${id}`, {
            method: 'DELETE',
            headers: serviceHeaders(),
            operation: 'Test account deletion',
        })
        if (result.status !== 200 && result.status !== 404) {
            throw new Error(
                `Test account deletion failed with status ${result.status}.`,
            )
        }
    })
}

async function authStorageKey(app: WebApp): Promise<string> {
    const cached = cachedAuthStorageKeys.get(app.baseUrl)
    if (cached) return cached
    // The page reads the same runtime config before it starts.
    const response = await fetch(new URL('/runtime-config.js', app.baseUrl))
    const script = await response.text()
    const match = /= (\{.*?\});\n/.exec(script)
    if (!response.ok || !match) {
        throw new Error('The web app served no runtime config.')
    }
    const config = JSON.parse(match[1]!) as {
        instanceId: string
        authStorageKey?: string
    }
    const key = config.authStorageKey ?? `memex-auth:${config.instanceId}`
    cachedAuthStorageKeys.set(app.baseUrl, key)
    return key
}

/**
 * Signs the browser in as the account without the sign-in page, as a returning
 * user whose session the browser kept. Only auth scenarios use the sign-in UI.
 * Call it before the first `app.open`.
 */
export async function signIn(
    app: WebApp,
    browser: Browser,
    account: TestAccount,
): Promise<void> {
    await timeOp('signIn', async () => {
        const session = await signedInSession(account)
        const key = await authStorageKey(app)
        // The session goes in once per tab, so a sign-out in the test sticks
        // across reloads.
        await browser.addInitScript(
            ({ key, value }: { key: string; value: string }) => {
                if (sessionStorage.getItem('memex-e2e-session-seeded')) return
                sessionStorage.setItem('memex-e2e-session-seeded', '1')
                localStorage.setItem(key, value)
            },
            { key, value: JSON.stringify(session) },
        )
    })
}

/**
 * A mobile website needs its own origin's storage. Seed only the trusted
 * top-level app before the public WebView exists. A browser-wide session
 * init script would also run in the third-party document on navigation.
 */
export async function signInMobileHost(
    app: WebApp,
    browser: Browser,
    account: TestAccount,
): Promise<void> {
    const session = await signedInSession(account)
    const key = await authStorageKey(app)
    await app.open('/runtime-config.js')
    await browser.evaluate(
        ({ origin, key, value }) => {
            if (location.origin !== origin || window !== top) {
                throw new Error('Expected the trusted mobile host')
            }
            localStorage.setItem(key, value)
            return true
        },
        {
            origin: new URL(app.baseUrl).origin,
            key,
            value: JSON.stringify(session),
        },
    )
}

/** A page saved for an account through the app's own save-by-URL function. */
export interface SavedPage {
    id: string
    url: string
    title: string | null
}

/**
 * Saves a real public page for the account, as a prerequisite for scenarios
 * whose tested action is not the save itself (opening, annotating, tagging a
 * saved page). Never use it where saving is the action under test.
 */
export async function savePage(
    account: TestAccount,
    url: string,
): Promise<SavedPage> {
    return timeOp(
        'savePage',
        async () => {
            const session = await signedInSession(account)
            const { publishableKey } = credentials()
            const body = await requireOk<{
                entity: { id: string; url?: string; title?: string | null }
            }>('/api/v1/functions/save-content-by-url', {
                method: 'POST',
                headers: {
                    'x-memex-key': publishableKey,
                    authorization: `Bearer ${session.access_token}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({ url }),
                operation: 'Prerequisite page save',
                timeoutMs: 120_000,
            })
            return {
                id: body.entity.id,
                url: body.entity.url ?? url,
                title: body.entity.title ?? null,
            }
        },
        { url },
    )
}

interface StoredSeedPreset {
    account: TestAccount
    pages: SeededPage[]
    tags: SeededTag[]
    notes: SeededNote[]
    views: SeededView[]
}

interface StoredSeedFile {
    version: number
    catalogHash: string
    seededAt: string
    presets: Record<string, StoredSeedPreset>
}

let cachedSeedCatalogHash: string | undefined
let cachedSeedFile: { path: string; data: StoredSeedFile } | undefined

function currentSeedCatalogHash(): string {
    if (cachedSeedCatalogHash) return cachedSeedCatalogHash
    const catalogFile = join(
        dirname(fileURLToPath(import.meta.url)),
        'seed-catalog.json',
    )
    const parsed = JSON.parse(readFileSync(catalogFile, 'utf8'))
    cachedSeedCatalogHash = createHash('sha256')
        .update(JSON.stringify(parsed))
        .digest('hex')
        .slice(0, 16)
    return cachedSeedCatalogHash
}

function wrapSeededPreset(
    presetName: SeedPresetName,
    raw: StoredSeedPreset,
): SeededAccountData {
    seededAccountIds.add(raw.account.id)
    const pages = raw.pages.map((page) => ({ ...page }))
    const tags = raw.tags.map((tag) => ({
        ...tag,
        contentIds: [...(tag.contentIds ?? [])],
    }))
    const notes = raw.notes.map((note) => ({ ...note }))
    const views = raw.views.map((view) => ({ ...view }))
    return {
        account: { ...raw.account },
        pages,
        tags,
        notes,
        views,
        page(url) {
            const match = pages.find(
                (item) => item.requestedUrl === url || item.url === url,
            )
            if (!match) {
                throw new Error(
                    `Seed preset "${presetName}" does not contain page ${url}.`,
                )
            }
            return match
        },
        tag(name) {
            const match = tags.find((item) => item.name === name)
            if (!match) {
                throw new Error(
                    `Seed preset "${presetName}" does not contain tag "${name}".`,
                )
            }
            return match
        },
        view(title) {
            const match = views.find((item) => item.title === title)
            if (!match) {
                throw new Error(
                    `Seed preset "${presetName}" does not contain view "${title}".`,
                )
            }
            return match
        },
    }
}

/**
 * Returns a shared, read-only seeded account and its pre-built data for the
 * namespace. Never mutate this account in a test; use `accounts.copy()` or
 * `accounts.create()` for mutating workflows.
 *
 * Reads `<namespace>/seed.json` created by `e2e:ns up` / `e2e:ns seed`. If a
 * lazy preset (such as `librarySixteen` or `libraryPdf`) or an unseeded
 * namespace is requested, seeds that preset once under a per-namespace lock.
 */
export async function seededAccount(
    preset: SeedPresetName,
): Promise<SeededAccountData> {
    return timeOp(
        'seededAccount',
        async () => {
            const { backend } = credentials()
            const seedPath = join(dirname(backend.envFile), 'seed.json')
            const expectedHash = currentSeedCatalogHash()
            const loadIfValid = (): StoredSeedFile | null => {
                if (
                    cachedSeedFile?.path === seedPath &&
                    cachedSeedFile.data.catalogHash === expectedHash &&
                    cachedSeedFile.data.presets[preset]
                ) {
                    return cachedSeedFile.data
                }
                if (!existsSync(seedPath)) return null
                const parsed = JSON.parse(
                    readFileSync(seedPath, 'utf8'),
                ) as StoredSeedFile
                if (parsed.catalogHash !== expectedHash) return null
                cachedSeedFile = { path: seedPath, data: parsed }
                return parsed
            }

            let data = loadIfValid()
            if (!data?.presets[preset]) {
                if (!backend.namespace) {
                    throw new Error(
                        `Seeded preset "${preset}" is unavailable: ${seedPath} is missing and no E2E_NAMESPACE is set.`,
                    )
                }
                const seederUrl = pathToFileURL(
                    join(
                        dirname(fileURLToPath(import.meta.url)),
                        'scripts/seed-namespace.mjs',
                    ),
                ).href
                const seeder = (await import(seederUrl)) as {
                    seedNamespace: (
                        ns: string,
                        opts?: { presets?: string[]; quiet?: boolean },
                    ) => Promise<StoredSeedFile>
                }
                data = await seeder.seedNamespace(backend.namespace, {
                    presets: [preset],
                    quiet: true,
                })
                cachedSeedFile = { path: seedPath, data }
            }
            const stored = data.presets[preset]
            if (!stored) {
                throw new Error(
                    `Seed preset "${preset}" was not found after seeding.`,
                )
            }
            return wrapSeededPreset(preset, stored)
        },
        { preset },
    )
}

async function drainQdrantUserIdsSync(
    contentIds: readonly string[],
): Promise<void> {
    if (contentIds.length === 0) return
    await timeOp(
        'copyAccount.qdrantSync',
        async () => {
            const { workersUrl, workerToken } = credentials()
            if (!workersUrl || !workerToken) {
                throw new Error(
                    'Cannot sync Qdrant user_ids for copied account: BACKGROUND_WORKERS_URL or BACKGROUND_WORKER_SERVICE_TOKEN is missing.',
                )
            }
            const drainOnce = async () => {
                const response = await fetch(
                    new URL('/run/qdrant-search-sync?wait=true', workersUrl),
                    {
                        method: 'POST',
                        headers: {
                            authorization: `Bearer ${workerToken}`,
                            'content-type': 'application/json',
                        },
                        body: JSON.stringify({ action: 'drain' }),
                        redirect: 'error',
                        signal: AbortSignal.timeout(60_000),
                    },
                )
                if (!response.ok) {
                    const text = await response.text()
                    throw new Error(
                        `Qdrant sync drain failed with status ${response.status}: ${text.slice(0, 300)}`,
                    )
                }
            }
            const uniqueIds = [...new Set(contentIds)]
            const deadline = Date.now() + 30_000
            for (;;) {
                await drainOnce()
                const rows = await serviceRows<{
                    content_id: string
                    revision: number
                    indexed_revision: number
                }>('qdrant_search_sync_queue', {
                    select: 'content_id,revision,indexed_revision',
                    content_id: `in.(${uniqueIds.join(',')})`,
                })
                const byId = new Map(rows.map((row) => [row.content_id, row]))
                const synced = uniqueIds.every((id) => {
                    const row = byId.get(id)
                    return (
                        row !== undefined &&
                        Number(row.indexed_revision) > 0 &&
                        Number(row.indexed_revision) >= Number(row.revision)
                    )
                })
                if (synced) return
                if (Date.now() >= deadline) {
                    throw new Error(
                        `Qdrant user_ids sync did not settle for copied content ids: ${uniqueIds.join(', ')}`,
                    )
                }
                await new Promise((resolve) => setTimeout(resolve, 150))
            }
        },
        { count: contentIds.length },
    )
}

/**
 * Creates a fresh confirmed account and copies library rows (and optionally
 * tags) from a seeded preset without re-fetching or re-indexing URLs, then
 * syncs Qdrant `user_ids` through the application's `qdrant-search-sync`
 * worker. Use `accounts.copy()` inside scenarios so teardown tracks it.
 */
export async function copyAccount(
    preset: SeedPresetName,
    options: CopyAccountOptions = {},
): Promise<CopiedAccountData> {
    return timeOp(
        'copyAccount',
        async () => {
            const source = await seededAccount(preset)
            const pages = options.urls
                ? options.urls.map((url) => source.page(url))
                : [...source.pages]
            const account = await createAccount({
                state: options.state,
                name: options.name,
                email: options.email,
            })

            const libraryIdByContent = new Map<string, string>()
            if (pages.length > 0) {
                const now = Date.now()
                const inserted = await timeOp(
                    'copyAccount.attachLibraryRows',
                    () =>
                        requireOk<{ id: string; content_id: string }[]>(
                            '/api/v1/rest/user_content_entities',
                            {
                                method: 'POST',
                                headers: {
                                    ...serviceHeaders(),
                                    prefer: 'return=representation',
                                },
                                body: JSON.stringify(
                                    pages.map((page, index) => ({
                                        user_id: account.id,
                                        content_id: page.id,
                                        // 1s spacing ending at now keeps newest-first order and "Today" filters valid.
                                        created_at: new Date(
                                            now -
                                                (pages.length - 1 - index) *
                                                    1000,
                                        ).toISOString(),
                                    })),
                                ),
                                operation: 'Copied account library attachment',
                            },
                        ),
                    { count: pages.length },
                )
                for (const row of inserted) {
                    libraryIdByContent.set(row.content_id, row.id)
                }
            }

            const copiedTags: PrerequisiteTag[] = []
            if (options.includeTags && source.tags.length > 0) {
                const copiedContentIds = new Set(pages.map((page) => page.id))
                const tagRows = source.tags.map((sourceTag) => ({
                    id: randomUUID(),
                    user_id: account.id,
                    type: 'tag',
                    name: sourceTag.name,
                    sourceContentIds: sourceTag.contentIds.filter((id) =>
                        copiedContentIds.has(id),
                    ),
                }))
                await timeOp(
                    'copyAccount.copyTags',
                    async () => {
                        await requireOk('/api/v1/rest/user_tags', {
                            method: 'POST',
                            headers: {
                                ...serviceHeaders(),
                                prefer: 'return=minimal',
                            },
                            body: JSON.stringify(
                                tagRows.map(({ id, user_id, type, name }) => ({
                                    id,
                                    user_id,
                                    type,
                                    name,
                                })),
                            ),
                            operation: 'Copied account tags creation',
                        })
                        const links = tagRows.flatMap((row) =>
                            row.sourceContentIds.map((contentId) => ({
                                user_id: account.id,
                                content_entity_id: contentId,
                                tag_id: row.id,
                                ...(libraryIdByContent.has(contentId)
                                    ? {
                                          user_library_id:
                                              libraryIdByContent.get(contentId),
                                      }
                                    : {}),
                            })),
                        )
                        if (links.length > 0) {
                            await requireOk(
                                '/api/v1/rest/user_content_entity_tags',
                                {
                                    method: 'POST',
                                    headers: {
                                        ...serviceHeaders(),
                                        prefer: 'return=minimal',
                                    },
                                    body: JSON.stringify(links),
                                    operation:
                                        'Copied account content tag links',
                                },
                            )
                        }
                    },
                    { count: tagRows.length },
                )
                for (const row of tagRows) {
                    copiedTags.push({ id: row.id, name: row.name })
                }
            }

            const webContentIds = pages
                .filter(
                    (page) => !/\/pdf\/|\.pdf(?:$|\?)/i.test(page.requestedUrl),
                )
                .map((page) => page.id)
            await drainQdrantUserIdsSync(webContentIds)

            return {
                account,
                pages,
                tags: copiedTags,
                page(url) {
                    const match = pages.find(
                        (item) => item.requestedUrl === url || item.url === url,
                    )
                    if (!match) {
                        throw new Error(
                            `Copied account from "${preset}" does not contain page ${url}.`,
                        )
                    }
                    return match
                },
                tag(name) {
                    const match = copiedTags.find((item) => item.name === name)
                    if (!match) {
                        throw new Error(
                            `Copied account from "${preset}" does not contain tag "${name}".`,
                        )
                    }
                    return match
                },
            }
        },
        { preset, urls: options.urls?.length ?? 'all' },
    )
}

function shouldDeleteAccountOnTeardown(explicitEmail: boolean): boolean {
    if (explicitEmail) return true
    if (process.env.E2E_DELETE_ACCOUNTS === '1') return true
    // Disposable E2E namespaces are discarded after runs; skip per-test cascade
    // deletion unless the account owns a fixed email (such as instance admin)
    // or the run targets an external/shared stack without E2E_NAMESPACE.
    return !configuredBackend?.namespace
}

/**
 * The account and probe fixtures, shared by the web `test` below and the
 * native `test` in testing/e2e/mobile/fixtures.ts.
 */
export const prerequisiteFixtures = {
    accounts: async (
        // oxlint-disable-next-line no-empty-pattern
        {}: object,
        use: (accounts: Accounts) => Promise<void>,
    ): Promise<void> => {
        const toDelete: TestAccount[] = []
        const register = (account: TestAccount, explicitEmail: boolean) => {
            if (shouldDeleteAccountOnTeardown(explicitEmail)) {
                toDelete.push(account)
                accountsScheduledForDeletion.add(account)
            }
        }
        await use({
            async create(options) {
                const account = await createAccount(options)
                register(account, Boolean(options?.email))
                return account
            },
            seeded: seededAccount,
            async copy(preset, options) {
                const copied = await copyAccount(preset, options)
                register(copied.account, Boolean(options?.email))
                return copied
            },
            planned(name) {
                const account = newAccount(name)
                register(account, false)
                return account
            },
            find: findAccount,
        })
        for (const account of toDelete) {
            const id = account.id || (await findAccount(account.email))?.id
            if (id) await deleteAccount(id)
        }
    },
    backend: async (
        // oxlint-disable-next-line no-empty-pattern
        {}: object,
        use: (backend: BackendProbe) => Promise<void>,
    ): Promise<void> => {
        await use(probe)
    },
}

export const test = base.extend<{ accounts: Accounts; backend: BackendProbe }>(
    prerequisiteFixtures,
)

/** Providers whose real API key a namespace can hold for live AI scenarios. */
export type LiveAiProvider = 'openrouter'

/**
 * The real API key of an AI provider for live AI scenarios: the
 * `E2E_OPENROUTER_API_KEY` environment variable, or the same line in
 * `provider-keys.env` beside the namespace's env file (a refresh of the
 * namespace keeps that file; copy the key there from the repo's local env
 * files; never commit or print it). Scenarios type it into the app's own
 * connect form, so connecting stays a UI action. Throws when the key is
 * missing, so a live AI scenario fails instead of passing without a provider.
 */
export function providerApiKey(provider: LiveAiProvider): string {
    const { backend } = credentials()
    const name = `E2E_${provider.toUpperCase()}_API_KEY`
    const fromEnv = process.env[name]?.trim()
    if (fromEnv) return fromEnv
    const keysFile = join(dirname(backend.envFile), 'provider-keys.env')
    let text = ''
    try {
        text = readFileSync(keysFile, 'utf8')
    } catch {
        // Reported below.
    }
    for (const line of text.split('\n')) {
        const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
        if (match?.[1] === name) {
            const value = match[2]!.replace(/^(['"])(.*)\1$/, '$2').trim()
            if (value) return value
        }
    }
    throw new Error(
        `${name} is not set and not in ${keysFile}. Put a working OpenRouter key there as ${name}=<key>.`,
    )
}

/**
 * Saves several real public pages for the account in parallel (see
 * `savePage`), in the given order of the list. Returns them in that order.
 */
export async function savePages(
    account: TestAccount,
    urls: readonly string[],
): Promise<SavedPage[]> {
    const saved: SavedPage[] = []
    // One after the other keeps the save order (newest = last url) stable.
    for (const url of urls) saved.push(await savePage(account, url))
    return saved
}

/** A tag that a fixture created for an account. */
export interface PrerequisiteTag {
    id: string
    name: string
}

/**
 * Creates a tag for the account and puts it on saved content, with the same
 * row writes the app's tagging makes as that user (row-level security
 * applies). For scenarios whose tested action is not the tagging itself.
 */
export async function tagContent(
    account: TestAccount,
    name: string,
    contentIds: readonly string[],
): Promise<PrerequisiteTag> {
    return timeOp(
        'tagContent',
        async () => {
            const headers = await userHeaders(account)
            const tag: PrerequisiteTag = { id: randomUUID(), name }
            await requireOk('/api/v1/rest/user_tags', {
                method: 'POST',
                headers: { ...headers, prefer: 'return=minimal' },
                body: JSON.stringify({
                    id: tag.id,
                    user_id: account.id,
                    type: 'tag',
                    name,
                }),
                operation: 'Prerequisite tag creation',
            })
            for (const contentId of contentIds) {
                const library = await requireOk<{ id: string }[]>(
                    `/api/v1/rest/user_content_entities?select=id&user_id=eq.${account.id}&content_id=eq.${contentId}`,
                    { method: 'GET', headers, operation: 'Library row lookup' },
                )
                await requireOk('/api/v1/rest/user_content_entity_tags', {
                    method: 'POST',
                    headers: { ...headers, prefer: 'return=minimal' },
                    body: JSON.stringify({
                        user_id: account.id,
                        content_entity_id: contentId,
                        tag_id: tag.id,
                        ...(library[0]
                            ? { user_library_id: library[0].id }
                            : {}),
                    }),
                    operation: 'Prerequisite content tagging',
                })
            }
            return tag
        },
        { count: contentIds.length },
    )
}

/** A view rule, in the shape the app's view functions take. */
export type PrerequisiteViewRule =
    | { type: 'query'; text: string }
    | { type: 'tag'; tagId: string }
    | { type: 'library' }
    | {
          type: 'group'
          operator: 'AND' | 'OR'
          children: PrerequisiteViewRule[]
      }
    | { type: 'not'; child: PrerequisiteViewRule }

/**
 * Creates a view for the account through the app's own create-view function.
 * For scenarios whose tested action is not creating the view.
 */
export async function createView(
    account: TestAccount,
    title: string,
    rule: PrerequisiteViewRule,
): Promise<{ id: string; title: string }> {
    return timeOp('createView', async () => {
        const body = await requireOk<{ view: { id: string; title: string } }>(
            '/api/v1/functions/create-view',
            {
                method: 'POST',
                headers: await userHeaders(account),
                body: JSON.stringify({
                    title,
                    scope: { version: 1, expression: rule },
                }),
                operation: 'Prerequisite view creation',
            },
        )
        return { id: body.view.id, title: body.view.title }
    })
}

/** A note that a fixture wrote on saved content. */
export interface PrerequisiteNote {
    id: string
    text: string
}

/**
 * Writes a page note (no quote) on saved content through the app's own
 * add-note-to-content function. For scenarios whose tested action is editing,
 * deleting, sharing or showing an existing note, never adding it.
 */
export async function addNote(
    account: TestAccount,
    contentId: string,
    text: string,
): Promise<PrerequisiteNote> {
    return timeOp('addNote', async () => {
        const body = await requireOk<{ entity: { id: string } }>(
            '/api/v1/functions/add-note-to-content',
            {
                method: 'POST',
                headers: await userHeaders(account),
                body: JSON.stringify({ content_id: contentId, note: text }),
                operation: 'Prerequisite note creation',
                timeoutMs: 120_000,
            },
        )
        return { id: body.entity.id, text }
    })
}

/**
 * Makes the browser continue as another person: `account` signed in, or
 * `null` for a signed-out visitor. Clears the browser's state (as a second
 * device would start) and reopens the app. Works after `signIn`, whose
 * session would otherwise come back with the cleared tab.
 */
export async function switchAccount(
    app: WebApp,
    browser: Browser,
    account: TestAccount | null,
): Promise<void> {
    const key = await authStorageKey(app)
    const value = account
        ? JSON.stringify(await signedInSession(account))
        : null
    const marker = `memex-e2e-session-switch-${randomUUID()}`
    // Registered after signIn's script, so it runs after it and wins.
    await browser.addInitScript(
        ({
            key,
            value,
            marker,
        }: {
            key: string
            value: string | null
            marker: string
        }) => {
            try {
                if (sessionStorage.getItem(marker)) return
                sessionStorage.setItem(marker, '1')
                if (value === null) localStorage.removeItem(key)
                else localStorage.setItem(key, value)
            } catch {
                // A sandboxed frame has no storage; the app's own page has.
            }
        },
        { key, value, marker },
    )
    await app.clearState()
}

/**
 * Puts the account in the private beta channel (an operator decision with no
 * user-facing control) and turns on one of its private-beta features in the
 * account's stored settings, as the Beta Features settings switch stores it.
 * For scenarios that use a feature behind a private-beta flag, such as
 * `sharingViews`. Call before the app loads the account's settings.
 */
export async function enablePrivateBetaFeature(
    account: TestAccount,
    flagId: string,
): Promise<void> {
    await requireOk(
        `/api/v1/rest/user_profiles?id=eq.${encodeURIComponent(account.id)}`,
        {
            method: 'PATCH',
            headers: { ...serviceHeaders(), prefer: 'return=minimal' },
            body: JSON.stringify({ beta_channel: true }),
            operation: 'Private beta enrolment',
        },
    )
    const headers = await userHeaders(account)
    const [profile] = await requireOk<
        { settings: Record<string, unknown> | null }[]
    >(
        `/api/v1/rest/user_profiles?select=settings&id=eq.${encodeURIComponent(account.id)}`,
        { method: 'GET', headers, operation: 'Settings read' },
    )
    // Stored settings map each settings id to its config.
    const settings = (profile?.settings ?? {}) as {
        featureFlags?: Record<string, boolean>
    }
    await requireOk(
        `/api/v1/rest/user_profiles?id=eq.${encodeURIComponent(account.id)}`,
        {
            method: 'PATCH',
            headers: { ...headers, prefer: 'return=minimal' },
            body: JSON.stringify({
                settings: {
                    ...settings,
                    featureFlags: { ...settings.featureFlags, [flagId]: true },
                },
            }),
            operation: 'Private beta feature switch',
        },
    )
}

/**
 * Ends every session of the account, as a sign-out "on all devices" from
 * another device would. A browser that the test signed in keeps its stored
 * session but can no longer use it.
 */
export async function signOutEverywhere(account: TestAccount): Promise<void> {
    const session = await signedInSession(account)
    const { publishableKey } = credentials()
    await requireOk('/api/v1/auth/logout?scope=global', {
        method: 'POST',
        headers: {
            'x-memex-key': publishableKey,
            authorization: `Bearer ${session.access_token}`,
        },
        operation: 'Sign-out of every session',
    })
}

/**
 * The account's stored user settings (`user_profiles.settings`) as the
 * account reads them. Post-action evidence for settings scenarios.
 */
export async function readUserSettings(
    account: TestAccount,
    // oxlint-disable-next-line typescript/no-explicit-any
): Promise<Record<string, any>> {
    // oxlint-disable-next-line typescript/no-explicit-any
    const [row] = await probe.rows<{ settings: Record<string, any> | null }>(
        account,
        'user_profiles',
        { id: `eq.${account.id}`, select: 'settings' },
    )
    return row?.settings ?? {}
}

/**
 * The instance admin address of the namespace (`E2E_ADMIN_EMAIL` in its env
 * file, also listed in `MEMEX_ADMIN_EMAILS`). Throws when it is not set up.
 */
export function instanceAdminEmail(): string {
    const { backend } = credentials()
    for (const line of readFileSync(backend.envFile, 'utf8').split('\n')) {
        const match = /^E2E_ADMIN_EMAIL=(.*)$/.exec(line.trim())
        if (match?.[1]) return match[1].trim()
    }
    throw new Error(
        `E2E_ADMIN_EMAIL is missing in ${backend.envFile}; add it and list it in MEMEX_ADMIN_EMAILS.`,
    )
}

/**
 * Deletes the views an account owns through the app's delete-view function.
 * Cleanup only: an account that still owns a view cannot be deleted (Memex
 * Auth's cascade into `views` is refused by the view lifecycle trigger), so
 * view scenarios use `testWithViews`, which runs this before the account
 * fixture deletes the account.
 */
export async function deleteOwnedViews(account: TestAccount): Promise<void> {
    await timeOp('deleteOwnedViews', async () => {
        const headers = await userHeaders(account)
        const views = await requireOk<{ id: string }[]>(
            `/api/v1/rest/views?select=id&user_id=eq.${account.id}`,
            { method: 'GET', headers, operation: 'Owned views lookup' },
        )
        for (const view of views) {
            await requireOk('/api/v1/functions/delete-view', {
                method: 'POST',
                headers,
                body: JSON.stringify({ viewId: view.id }),
                operation: 'Owned view cleanup',
            })
        }
    })
}

/** Accounts whose views are removed after the test (see `deleteOwnedViews`). */
export interface ViewOwners {
    track(account: TestAccount): void
}

/**
 * The web `test` with a `viewOwners` fixture. It depends on `accounts`, so its
 * cleanup runs before the accounts are deleted.
 */
export const testWithViews = test.extend<{ viewOwners: ViewOwners }>({
    viewOwners: async (
        { accounts }: { accounts: Accounts },
        use: (owners: ViewOwners) => Promise<void>,
    ): Promise<void> => {
        void accounts
        const owners: TestAccount[] = []
        await use({ track: (account) => owners.push(account) })
        for (const account of owners) {
            if (account.id && accountsScheduledForDeletion.has(account)) {
                await deleteOwnedViews(account)
            }
        }
    },
})

/**
 * Pays the Stripe test-mode Checkout page in the browser's active tab with
 * Stripe's public test card 4242 4242 4242 4242. Stripe's hosted page is
 * outside Memex, and its card form lives in Stripe's own frame, so this
 * adapter reaches into that frame; scenarios cannot. Test mode only: the
 * namespace must hold a `sk_test_` key.
 */
export async function payStripeTestCheckout(browser: Browser): Promise<void> {
    const form = browser.frameLocator(
        'iframe[title="Secure embedded form frame"]',
    )
    const fill = async (label: RegExp, value: string) => {
        const field = form.getByRole('textbox', { name: label }).first()
        await field.waitFor({ state: 'visible', timeout: 60_000 })
        await field.fill(value)
    }
    // Memex opens Checkout for the account's Stripe customer, so the email
    // is already filled in. Checkout lists several payment methods; the card form opens on "Card".
    const card = form.getByText('Card', { exact: true }).first()
    await card.waitFor({ state: 'visible', timeout: 60_000 })
    await card.click()
    await fill(/Card number/i, '4242 4242 4242 4242')
    await fill(/Expiration/i, '12 / 34')
    await fill(/CVC|Security code/i, '123')
    await fill(/Cardholder name|Name on card/i, 'E2E Tester')
    const zip = form.getByRole('textbox', { name: /ZIP|Postal/i }).first()
    if (await zip.isVisible().catch(() => false)) await zip.fill('10001')
    // Exactly "Pay": the Apple Pay and Link buttons start with the same word.
    await form.getByRole('button', { name: 'Pay', exact: true }).click()
}

/**
 * Deletes a view through the app's own delete-view function. Scenarios that
 * create a view call it at the end: deleting an account that still owns a
 * view fails (the views lifecycle trigger refuses the cascade delete), which
 * would fail the test in teardown.
 */
export async function deleteView(
    account: TestAccount,
    viewId: string,
): Promise<void> {
    await requireOk('/api/v1/functions/delete-view', {
        method: 'POST',
        headers: await userHeaders(account),
        body: JSON.stringify({ viewId }),
        operation: 'View cleanup',
    })
}

/**
 * Creates a keyword auto-tag rule for one of the account's tags through the
 * app's own create-auto-tagging-rule function, as the rule designer saves it.
 * For scenarios whose tested action is changing, switching off or deleting a
 * rule, never creating it.
 */
export async function createKeywordRule(
    account: TestAccount,
    tagId: string,
    keyword: string,
    options: { enabled?: boolean } = {},
): Promise<{ id: string }> {
    const body = await requireOk<{ ruleId: string }>(
        '/api/v1/functions/create-auto-tagging-rule',
        {
            method: 'POST',
            headers: await userHeaders(account),
            body: JSON.stringify({
                data: {
                    tag_id: tagId,
                    add_tag_ids: [tagId],
                    enabled: options.enabled ?? true,
                    text_queries: [keyword],
                    ai_prompt: null,
                    content_types: [],
                    condition_expression: { type: 'keyword', text: keyword },
                },
            }),
            operation: 'Prerequisite auto-tag rule creation',
        },
    )
    return { id: body.ruleId }
}

/**
 * Stores the account's Kindle sync state as the extension's Kindle importer
 * writes it after a sync (`user_profiles.settings.kindleImport`), for
 * scenarios about how the web app reacts to that state. `errorMessage` must
 * be a message the importer really produces.
 */
export async function storeKindleSyncState(
    account: TestAccount,
    state: { status: 'error' | 'success'; errorMessage: string | null },
): Promise<void> {
    const headers = await userHeaders(account)
    const [profile] = await requireOk<
        { settings: Record<string, unknown> | null }[]
    >(
        `/api/v1/rest/user_profiles?select=settings&id=eq.${encodeURIComponent(account.id)}`,
        { method: 'GET', headers, operation: 'Settings read' },
    )
    const settings = (profile?.settings ?? {}) as Record<string, unknown>
    const existing = (settings.kindleImport ?? {}) as Record<string, unknown>
    await requireOk(
        `/api/v1/rest/user_profiles?id=eq.${encodeURIComponent(account.id)}`,
        {
            method: 'PATCH',
            headers: { ...headers, prefer: 'return=minimal' },
            body: JSON.stringify({
                settings: {
                    ...settings,
                    kindleImport: {
                        syncsPerDay: 4,
                        marketplaceDomain: 'amazon.com',
                        lastSyncAt: null,
                        ...existing,
                        enabled: true,
                        status: state.status,
                        errorMessage: state.errorMessage,
                    },
                },
            }),
            operation: 'Kindle sync state',
        },
    )
}

/** The token fragment a sign-in callback carries (`/auth#access_token=…`). */
export interface SignInCallbackTokens {
    accessToken: string
    refreshToken: string
    expiresIn: number
    tokenType: string
}

/**
 * Real tokens of a fresh session of the account, made outside the test's
 * browser (a password sign-in against Memex Auth), in the shape a sign-in
 * callback carries them. For scenarios where someone else hands the browser a
 * callback link it never asked for.
 */
export async function signInCallbackTokens(
    account: TestAccount,
): Promise<SignInCallbackTokens> {
    const session = await signedInSession(account)
    return {
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        expiresIn: session.expires_in,
        tokenType: session.token_type,
    }
}
