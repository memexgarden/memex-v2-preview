import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
    gatewayJson,
    namespaceEnvironment,
    signInExtensionTestAccountToken,
    type NamespaceEnvironment,
} from './fixture-gateway.ts'
import { test as base } from '@e2e-dev/web'
import { expect } from 'e2e'
import { Pool } from 'pg'
import { evidenceFixture, type Evidence } from '../evidence.ts'
import { ExtensionHarness } from './helpers.ts'
import { ExtensionSignInPageObject } from '../page-objects/extension-sign-in-page-object.ts'
import {
    resolveExtensionNamespace,
    type ExtensionNamespace,
} from './namespace.ts'

/**
 * Extension-only fixtures. Prerequisites only: the action under test always
 * goes through the extension UI. The database reads here are post-action
 * evidence, never a replacement for the UI action.
 */

import type { ExtensionDatabase, ExtensionTestUser } from './fixture-types.ts'

export type { ExtensionDatabase, ExtensionTestUser }
export {
    createCitedPageChatThreadAsAccount,
    type CitedPageChatThread,
} from './fixtures-cited-chat.ts'

/**
 * Brings a new account past onboarding so it lands on the dashboard.
 * TEMPORARY COPY of `markOnboardingComplete` in testing/e2e/fixtures.ts (the
 * web harness owns it and does not export it); replace with an import once
 * it is exported.
 */
async function completeOnboarding(
    namespace: ExtensionNamespace,
    env: NamespaceEnvironment,
    user: ExtensionTestUser,
): Promise<void> {
    const session = await gatewayJson<{ access_token: string }>(
        namespace,
        '/api/v1/auth/token?grant_type=password',
        {
            method: 'POST',
            headers: {
                'x-memex-key': env.MEMEX_PUBLISHABLE_KEY,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                email: user.email,
                password: user.password,
            }),
            operation: 'Password sign-in',
        },
    )
    const headers = {
        'x-memex-key': env.MEMEX_PUBLISHABLE_KEY,
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
    }
    await gatewayJson(namespace, '/api/v1/functions/initialize-user', {
        method: 'POST',
        headers,
        body: JSON.stringify({ userId: user.id }),
        operation: 'Test account initialization',
    })
    await gatewayJson(namespace, '/api/v1/functions/complete-onboarding', {
        method: 'POST',
        headers,
        body: '{}',
        operation: 'Test account onboarding completion',
    })
    const completedAt = new Date().toISOString()
    await gatewayJson(
        namespace,
        `/api/v1/rest/user_profiles?id=eq.${encodeURIComponent(user.id)}`,
        {
            method: 'PATCH',
            headers: {
                'x-memex-key': env.MEMEX_SERVICE_ROLE_KEY,
                authorization: `Bearer ${env.MEMEX_SERVICE_ROLE_KEY}`,
                'content-type': 'application/json',
                prefer: 'return=minimal',
            },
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
    )
}

/**
 * The account the extension is signed in with: a confirmed email account
 * past onboarding, made through the auth admin API (a prerequisite, not the
 * action under test). It is remembered next to the browser profile, so every
 * worker of the run (a worker restarts after a failed test) uses the account
 * the shared profile is signed in with. prepare.ts deletes it with the
 * profile file; the namespace database keeps the row.
 */
async function profileTestUser(
    namespace: ExtensionNamespace,
    env: NamespaceEnvironment,
): Promise<ExtensionTestUser> {
    const file = `${namespace.profileDir}.user.json`
    try {
        return JSON.parse(await readFile(file, 'utf8')) as ExtensionTestUser
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw error
        }
    }
    const email = `extension-e2e-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}@testing.memex.garden`
    const password = `Ext-${randomUUID()}`
    const created = await gatewayJson<{ id: string }>(
        namespace,
        '/api/v1/auth/admin/users',
        {
            method: 'POST',
            headers: {
                'x-memex-key': env.MEMEX_SERVICE_ROLE_KEY,
                authorization: `Bearer ${env.MEMEX_SERVICE_ROLE_KEY}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                email,
                password,
                email_confirm: true,
                app_metadata: { ui_e2e_managed: true },
                user_metadata: {
                    ui_e2e_managed: true,
                    full_name: 'Extension E2E',
                },
            }),
            operation: 'Test account creation',
        },
    )
    const user = { id: created.id, email, password }
    await completeOnboarding(namespace, env, user)
    await writeFile(file, JSON.stringify(user), { mode: 0o600 })
    return user
}

/**
 * Creates a fresh confirmed test account past onboarding for multi-user
 * extension scenarios without touching the shared browser profile user.
 */
export async function createExtensionTestAccount(
    namespace: ExtensionNamespace,
): Promise<ExtensionTestUser> {
    const env = await namespaceEnvironment(namespace)
    const email = `extension-e2e-peer-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}@testing.memex.garden`
    const password = `Ext-${randomUUID()}`
    const created = await gatewayJson<{ id: string }>(
        namespace,
        '/api/v1/auth/admin/users',
        {
            method: 'POST',
            headers: {
                'x-memex-key': env.MEMEX_SERVICE_ROLE_KEY,
                authorization: `Bearer ${env.MEMEX_SERVICE_ROLE_KEY}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                email,
                password,
                email_confirm: true,
                app_metadata: { ui_e2e_managed: true },
                user_metadata: {
                    ui_e2e_managed: true,
                    full_name: 'Extension E2E Peer',
                },
            }),
            operation: 'Peer test account creation',
        },
    )
    const user = { id: created.id, email, password }
    await completeOnboarding(namespace, env, user)
    return user
}

/**
 * Highlights an existing passage as a second account through the real
 * `save-content-entity` application API (same contract as the extension).
 */
export async function highlightPassageAsAccount(
    namespace: ExtensionNamespace,
    user: ExtensionTestUser,
    params: {
        pageId: string
        pageUrl: string
        pageTitle: string
        selector: {
            id: string
            externalId: string
            quote: string
            prefix?: string | null
            suffix?: string | null
            start?: number | null
            end?: number | null
            color?: number
        }
    },
): Promise<{ annotationId: string; selectorId: string }> {
    const env = await namespaceEnvironment(namespace)
    const accessToken = await signInExtensionTestAccountToken(
        namespace,
        env,
        user,
    )
    const annotationId = randomUUID()
    const color = params.selector.color ?? 1
    const response = await gatewayJson<{
        entity?: { id?: string }
        entities?: Array<{ id?: string; type?: string }>
    }>(namespace, '/api/v1/functions/save-content-entity', {
        method: 'POST',
        headers: {
            'x-memex-key': env.MEMEX_PUBLISHABLE_KEY,
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
        },
        body: JSON.stringify({
            data: {
                id: annotationId,
                type: 'annotation',
                content: {
                    type: 'doc',
                    content: [
                        {
                            type: 'memex-reference',
                            attrs: { contentId: params.selector.id },
                        },
                    ],
                },
                tag_ids: [],
            },
            relatedContentIds: [params.selector.id, params.pageId],
            unsavedReferences: [
                {
                    clientReferenceId: params.pageId,
                    entity: {
                        id: params.pageId,
                        type: 'web',
                        url: params.pageUrl,
                        external_id: params.selector.externalId,
                        title: params.pageTitle,
                    },
                },
                {
                    clientReferenceId: params.selector.id,
                    entity: {
                        id: params.selector.id,
                        type: 'selector',
                        selector_type: 'text_selector',
                        target_id: params.pageId,
                        external_id: params.selector.externalId,
                        quote: params.selector.quote,
                        ...(params.selector.prefix != null
                            ? { prefix: params.selector.prefix }
                            : {}),
                        ...(params.selector.suffix != null
                            ? { suffix: params.selector.suffix }
                            : {}),
                        ...(params.selector.start != null
                            ? { start: params.selector.start }
                            : {}),
                        ...(params.selector.end != null
                            ? { end: params.selector.end }
                            : {}),
                        color,
                    },
                },
            ],
        }),
        operation: 'Save highlight annotation as peer account',
    })
    const savedSelector = response.entities?.find(
        (entity) => entity.type === 'selector',
    )
    return {
        annotationId: response.entity?.id ?? annotationId,
        selectorId: savedSelector?.id ?? params.selector.id,
    }
}

/**
 * Saves a web page as another account with the page HTML the extension sends
 * (the live page as served, fetched here), through the real
 * `save-content-entity` application API. Prerequisite for multi-user
 * scenarios; returns the saved page's content entity id.
 */
export async function savePageWithBrowserCopyAsAccount(
    namespace: ExtensionNamespace,
    user: ExtensionTestUser,
    params: { url: string },
): Promise<string> {
    const env = await namespaceEnvironment(namespace)
    const accessToken = await signInExtensionTestAccountToken(
        namespace,
        env,
        user,
    )
    const page = await fetch(params.url, {
        signal: AbortSignal.timeout(60_000),
    })
    if (!page.ok) {
        throw new Error(
            `The live page ${params.url} answered with status ${page.status}`,
        )
    }
    const html = await page.text()
    const response = await gatewayJson<{ entity?: { id?: string } }>(
        namespace,
        '/api/v1/functions/save-content-entity',
        {
            method: 'POST',
            headers: {
                'x-memex-key': env.MEMEX_PUBLISHABLE_KEY,
                authorization: `Bearer ${accessToken}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                data: { type: 'web', url: params.url, html },
            }),
            operation: 'Save page with browser copy as peer account',
        },
    )
    const id = response.entity?.id
    if (!id) {
        throw new Error('The peer save returned no content entity id')
    }
    return id
}

/**
 * Reads a highlight selector's colour for `user` through the same page
 * annotations RPC the extension uses when loading highlights on a page.
 */
export async function readPageHighlightColorForAccount(
    namespace: ExtensionNamespace,
    user: ExtensionTestUser,
    params: { pageId: string; selectorId: string },
): Promise<number | null> {
    const env = await namespaceEnvironment(namespace)
    const accessToken = await signInExtensionTestAccountToken(
        namespace,
        env,
        user,
    )
    const grouped = await gatewayJson<{
        references?: Array<{
            referenced_payload?: Array<{
                referenced_content_id?: string
                payload?: { color?: unknown }
            }>
        }>
    }>(
        namespace,
        '/api/v1/rest/rpc/get_current_user_page_annotations_grouped',
        {
            method: 'POST',
            headers: {
                'x-memex-key': env.MEMEX_PUBLISHABLE_KEY,
                authorization: `Bearer ${accessToken}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                p_content_entity_ids: [params.pageId],
                p_include_relationships: false,
                p_selector_scope: 'page',
                p_current_content_entity_id: params.pageId,
            }),
            operation: 'Read page annotations for account',
        },
    )
    for (const reference of grouped?.references ?? []) {
        for (const item of reference.referenced_payload ?? []) {
            if (item.referenced_content_id === params.selectorId) {
                const color = item.payload?.color
                return typeof color === 'number' ? color : null
            }
        }
    }
    return null
}

export const test = base.extend<
    {
        extension: ExtensionHarness
        signedInExtension: ExtensionTestUser
        evidence: Evidence
    },
    {
        extensionNamespace: ExtensionNamespace
        extensionUser: ExtensionTestUser
        extensionDb: ExtensionDatabase
    }
>({
    extensionNamespace: [
        // oxlint-disable-next-line no-empty-pattern
        async ({}, use) => {
            await use(resolveExtensionNamespace())
        },
        { scope: 'worker' },
    ],
    extensionUser: [
        async ({ extensionNamespace }, use) => {
            await use(
                await profileTestUser(
                    extensionNamespace,
                    await namespaceEnvironment(extensionNamespace),
                ),
            )
        },
        { scope: 'worker' },
    ],
    extensionDb: [
        async ({ extensionNamespace }, use) => {
            const env = await namespaceEnvironment(extensionNamespace)
            const pool = new Pool({
                connectionString: env.DATABASE_URL,
                max: 2,
            })
            await use({
                async query(sql, params = []) {
                    const client = await pool.connect()
                    try {
                        // Evidence only: a probe can never write.
                        await client.query('begin read only')
                        const { rows } = await client.query(sql, params)
                        await client.query('rollback')
                        return rows
                    } finally {
                        client.release()
                    }
                },
            })
            await pool.end()
        },
        { scope: 'worker' },
    ],
    extension: async ({ extensionNamespace }, use) => {
        await use(new ExtensionHarness(extensionNamespace))
    },
    /**
     * The extension signed in as `extensionUser`, for `signed-in/` scenarios.
     * The shared profile keeps the sign-in, so only the run's first scenario
     * signs in, through the extension's own sign-in screen (prerequisite;
     * `fresh-install/sign-in.e2e.ts` is the scenario that tests it). Right
     * after that sign-in the active tab shows the web dashboard the extension
     * routes to; navigate where the scenario starts.
     */
    signedInExtension: async (
        { browser, screen, extension, extensionUser },
        use,
    ) => {
        const { profileMode, profileDir } = extension.namespace
        if (profileMode !== 'shared') {
            throw new Error(
                'signedInExtension belongs to scenarios/extension/signed-in/ (shared profile)',
            )
        }
        // Signed in already, the sign-in page closes its own tab, so the
        // harness records the profile's sign-in instead of probing the UI.
        const marker = `${profileDir}.signed-in`
        if (!existsSync(marker)) {
            await extension.openOptions(browser, 'auth')
            const signIn = new ExtensionSignInPageObject(screen)
            await expect(signIn.heading).toBeVisible()
            await signIn.logInWithEmail(
                extensionUser.email,
                extensionUser.password,
            )
            // After a sign-in the extension routes the tab to the dashboard;
            // that redirect is the proof. The "Login successful" heading shows
            // only briefly before it, and a loaded machine (shards running side
            // by side) can miss it. fresh-install/sign-in.e2e.ts asserts it.
            await browser.waitForURL(
                `${extension.namespace.serverOrigin}/dashboard`,
            )
            await writeFile(marker, extensionUser.id)
        }
        await use(extensionUser)
    },
    // Declared after signedInExtension, so the sign-in runs before the
    // evidence width and theme apply.
    evidence: evidenceFixture,
})

/**
 * A live AI provider key for the namespace, for scenarios whose prerequisite
 * is a connected AI account (the connection itself is entered through the
 * real Settings UI). Read from `E2E_<PROVIDER>_API_KEY` in the environment
 * or in `.cache/e2e/<ns>/provider-keys.env`; never printed. Throws when it
 * is missing, so a missing key fails as a fixture failure.
 */
export function extensionProviderApiKey(
    namespace: ExtensionNamespace,
    provider: 'openrouter',
): string {
    const name = `E2E_${provider.toUpperCase()}_API_KEY`
    const fromEnv = process.env[name]?.trim()
    if (fromEnv) return fromEnv
    const file = resolve(namespace.home, 'provider-keys.env')
    const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
    for (const line of text.split('\n')) {
        const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
        if (match?.[1] === name && match[2]!.trim()) {
            return match[2]!.replace(/^(['"])(.*)\1$/, '$2').trim()
        }
    }
    throw new Error(`${name} is not set and not in ${file}.`)
}
