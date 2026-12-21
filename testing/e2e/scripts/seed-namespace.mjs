#!/usr/bin/env node
// Seeds an isolated E2E backend namespace with reusable test accounts backed
// by real public, non-political web pages, tags, views and notes.
//
// All data is created through the namespace's trusted application APIs (Memex
// Auth admin route, save-content-by-url, PostgREST, create-view,
// add-note-to-content, and the qdrant-search-sync worker). Credentials are
// written to .cache/e2e/<ns>/seed.json (mode 0600) and never printed.
//
// Usage: node testing/e2e/scripts/seed-namespace.mjs <namespace> [--reseed] [--preset <name>]

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '../../..')
const e2eRoot = path.join(repoRoot, '.cache/e2e')
const catalogPath = path.resolve(scriptDir, '../seed-catalog.json')

export function loadSeedCatalog() {
    return JSON.parse(readFileSync(catalogPath, 'utf8'))
}

export function seedCatalogHash(catalog = loadSeedCatalog()) {
    return createHash('sha256')
        .update(JSON.stringify(catalog))
        .digest('hex')
        .slice(0, 16)
}

function parseEnvFile(text) {
    const values = {}
    for (const line of text.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eq = trimmed.indexOf('=')
        if (eq <= 0) continue
        let value = trimmed.slice(eq + 1)
        if (
            value.length >= 2 &&
            ((value.startsWith('"') && value.endsWith('"')) ||
                (value.startsWith("'") && value.endsWith("'")))
        ) {
            value = value.slice(1, -1)
        }
        values[trimmed.slice(0, eq)] = value
    }
    return values
}

export function namespaceSeedStatus(home) {
    const envFile = path.join(home, '.env')
    if (!existsSync(envFile)) {
        return { ready: false, missing: ['envFile'] }
    }
    const env = parseEnvFile(readFileSync(envFile, 'utf8'))
    const missing = []
    if (!env.STRIPE_SECRET_KEY?.trim()) missing.push('STRIPE_SECRET_KEY')
    if (!env.OPENROUTER_API_KEY?.trim()) missing.push('OPENROUTER_API_KEY')
    return { ready: missing.length === 0, missing }
}

function processAlive(pid) {
    try {
        process.kill(pid, 0)
        return true
    } catch {
        return false
    }
}

async function withSeedLock(home, fn) {
    const lockDir = path.join(home, 'seed.lock')
    for (;;) {
        try {
            await mkdir(lockDir)
            await writeFile(path.join(lockDir, 'pid'), String(process.pid))
            break
        } catch (error) {
            if (error.code !== 'EEXIST') throw error
            const pid = Number(
                await readFile(path.join(lockDir, 'pid'), 'utf8').catch(
                    () => '0',
                ),
            )
            if (pid && !processAlive(pid)) {
                await rm(lockDir, { recursive: true, force: true })
                continue
            }
            await sleep(500)
        }
    }
    try {
        return await fn()
    } finally {
        await rm(lockDir, { recursive: true, force: true })
    }
}

async function requestJson(baseUrl, urlPath, init) {
    const response = await fetch(new URL(urlPath, baseUrl), {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(init.timeoutMs ?? 60_000),
    })
    const text = await response.text()
    let body = text
    try {
        body = text ? JSON.parse(text) : null
    } catch {
        // Keep text for error reporting.
    }
    if (response.status < 200 || response.status >= 300) {
        throw new Error(
            `${init.operation} failed with status ${response.status}: ${JSON.stringify(body).slice(0, 300)}`,
        )
    }
    return body
}

function createApiClient(info, env) {
    const serviceRoleKey = env.MEMEX_SERVICE_ROLE_KEY || env.SERVICE_ROLE_KEY
    const publishableKey = env.MEMEX_PUBLISHABLE_KEY || env.MEMEX_ANON_KEY
    if (!serviceRoleKey || !publishableKey) {
        throw new Error(
            `${info.envFile} has no service role or publishable key.`,
        )
    }
    const workersPort = info.ports?.workers
    const workersUrl = workersPort ? `http://127.0.0.1:${workersPort}` : null
    const workerToken = env.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() || ''

    const serviceHeaders = () => ({
        'x-memex-key': serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
        'content-type': 'application/json',
    })

    const userHeaders = (accessToken) => ({
        'x-memex-key': publishableKey,
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
    })

    return {
        async createReadyAccount(name, presetName) {
            const idSuffix = randomUUID().slice(0, 8)
            const email = `e2e-seed-${presetName.toLowerCase()}-${Date.now().toString(36)}-${idSuffix}@testing.memex.garden`
            const password = `E2e-${randomBytes(12).toString('base64url')}`
            const created = await requestJson(
                info.apiUrl,
                '/api/v1/auth/admin/users',
                {
                    method: 'POST',
                    headers: serviceHeaders(),
                    body: JSON.stringify({
                        email,
                        password,
                        email_confirm: true,
                        app_metadata: {
                            ui_e2e_managed: true,
                            ui_e2e_seeded: true,
                            ui_e2e_preset: presetName,
                        },
                        user_metadata: {
                            ui_e2e_managed: true,
                            ui_e2e_seeded: true,
                            full_name: name,
                        },
                    }),
                    operation: `Seed account creation (${presetName})`,
                },
            )
            const session = await requestJson(
                info.apiUrl,
                '/api/v1/auth/token?grant_type=password',
                {
                    method: 'POST',
                    headers: {
                        'x-memex-key': publishableKey,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ email, password }),
                    operation: `Seed account sign-in (${presetName})`,
                },
            )
            const headers = userHeaders(session.access_token)
            await requestJson(
                info.apiUrl,
                '/api/v1/functions/initialize-user',
                {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ userId: created.id }),
                    operation: `Seed account initialization (${presetName})`,
                    timeoutMs: 120_000,
                },
            )
            await requestJson(
                info.apiUrl,
                '/api/v1/functions/complete-onboarding',
                {
                    method: 'POST',
                    headers,
                    body: '{}',
                    operation: `Seed account onboarding (${presetName})`,
                },
            )
            const completedAt = new Date().toISOString()
            await requestJson(
                info.apiUrl,
                `/api/v1/rest/user_profiles?id=eq.${encodeURIComponent(created.id)}`,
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
                    operation: `Seed account dashboard readiness (${presetName})`,
                },
            )
            return {
                account: {
                    id: created.id,
                    email,
                    password,
                    name,
                },
                accessToken: session.access_token,
            }
        },

        async savePage(accessToken, url) {
            const body = await requestJson(
                info.apiUrl,
                '/api/v1/functions/save-content-by-url',
                {
                    method: 'POST',
                    headers: userHeaders(accessToken),
                    body: JSON.stringify({ url }),
                    operation: `Seed page save (${url})`,
                    timeoutMs: 180_000,
                },
            )
            return {
                id: body.entity.id,
                url: body.entity.url ?? url,
                requestedUrl: url,
                title: body.entity.title ?? null,
            }
        },

        async attachLibraryRows(userId, pages) {
            if (pages.length === 0) return []
            const now = Date.now()
            const payload = pages.map((page, index) => ({
                user_id: userId,
                content_id: page.id,
                // Space rows by 1s ending at now so newest-first order is deterministic.
                created_at: new Date(
                    now - (pages.length - 1 - index) * 1000,
                ).toISOString(),
            }))
            return requestJson(info.apiUrl, '/api/v1/rest/user_content_entities', {
                method: 'POST',
                headers: {
                    ...serviceHeaders(),
                    prefer: 'return=representation',
                },
                body: JSON.stringify(payload),
                operation: 'Seed library row attachment',
            })
        },

        async createTag(accessToken, userId, name, contentIds) {
            const headers = userHeaders(accessToken)
            const tag = { id: randomUUID(), name, contentIds: [...contentIds] }
            await requestJson(info.apiUrl, '/api/v1/rest/user_tags', {
                method: 'POST',
                headers: { ...headers, prefer: 'return=minimal' },
                body: JSON.stringify({
                    id: tag.id,
                    user_id: userId,
                    type: 'tag',
                    name,
                }),
                operation: `Seed tag creation (${name})`,
            })
            if (contentIds.length > 0) {
                const libraryRows = await requestJson(
                    info.apiUrl,
                    `/api/v1/rest/user_content_entities?select=id,content_id&user_id=eq.${encodeURIComponent(userId)}&content_id=in.(${contentIds.join(',')})`,
                    {
                        method: 'GET',
                        headers,
                        operation: 'Seed library row lookup for tagging',
                    },
                )
                const libraryByContent = new Map(
                    libraryRows.map((row) => [row.content_id, row.id]),
                )
                const links = contentIds.map((contentId) => ({
                    user_id: userId,
                    content_entity_id: contentId,
                    tag_id: tag.id,
                    ...(libraryByContent.has(contentId)
                        ? { user_library_id: libraryByContent.get(contentId) }
                        : {}),
                }))
                await requestJson(
                    info.apiUrl,
                    '/api/v1/rest/user_content_entity_tags',
                    {
                        method: 'POST',
                        headers: { ...headers, prefer: 'return=minimal' },
                        body: JSON.stringify(links),
                        operation: `Seed content tagging (${name})`,
                    },
                )
            }
            return tag
        },

        async addNote(accessToken, contentId, text) {
            const body = await requestJson(
                info.apiUrl,
                '/api/v1/functions/add-note-to-content',
                {
                    method: 'POST',
                    headers: userHeaders(accessToken),
                    body: JSON.stringify({ content_id: contentId, note: text }),
                    operation: 'Seed note creation',
                    timeoutMs: 120_000,
                },
            )
            return { id: body.entity.id, contentId, text }
        },

        async createView(accessToken, title, rule) {
            const body = await requestJson(
                info.apiUrl,
                '/api/v1/functions/create-view',
                {
                    method: 'POST',
                    headers: userHeaders(accessToken),
                    body: JSON.stringify({
                        title,
                        scope: { version: 1, expression: rule },
                    }),
                    operation: `Seed view creation (${title})`,
                },
            )
            return { id: body.view.id, title: body.view.title }
        },

        async drainQdrantSync() {
            if (!workersUrl || !workerToken) return null
            return requestJson(
                workersUrl,
                '/run/qdrant-search-sync?wait=true',
                {
                    method: 'POST',
                    headers: {
                        authorization: `Bearer ${workerToken}`,
                        'content-type': 'application/json',
                    },
                    body: JSON.stringify({ action: 'drain' }),
                    operation: 'Seed Qdrant search sync drain',
                    timeoutMs: 120_000,
                },
            )
        },

        async waitForPdfIngestionTitle(contentId, fallbackTitle, timeoutMs = 60_000) {
            const deadline = Date.now() + timeoutMs
            while (Date.now() < deadline) {
                const jobs = await requestJson(
                    info.apiUrl,
                    `/api/v1/rest/pdf_ingestion_jobs?select=status&content_entity_id=eq.${encodeURIComponent(contentId)}`,
                    {
                        method: 'GET',
                        headers: serviceHeaders(),
                        operation: 'Seed PDF ingestion status read',
                    },
                )
                const done =
                    jobs.length > 0 &&
                    jobs.every(
                        (job) =>
                            job.status === 'completed' ||
                            job.status === 'failed',
                    )
                if (done) break
                await sleep(500)
            }
            const rows = await requestJson(
                info.apiUrl,
                `/api/v1/rest/content_entities?select=metadata&id=eq.${encodeURIComponent(contentId)}`,
                {
                    method: 'GET',
                    headers: serviceHeaders(),
                    operation: 'Seed PDF title read',
                },
            )
            const liveTitle = rows[0]?.metadata?.title
            return typeof liveTitle === 'string' && liveTitle.trim()
                ? liveTitle
                : fallbackTitle
        },

        async waitForQdrantIndexed(contentIds, timeoutMs = 90_000) {
            if (contentIds.length === 0) return
            const uniqueIds = [...new Set(contentIds)]
            const deadline = Date.now() + timeoutMs
            while (Date.now() < deadline) {
                const rows = await requestJson(
                    info.apiUrl,
                    `/api/v1/rest/qdrant_search_sync_queue?select=content_id,revision,indexed_revision&content_id=in.(${uniqueIds.join(',')})`,
                    {
                        method: 'GET',
                        headers: serviceHeaders(),
                        operation: 'Seed Qdrant sync status read',
                    },
                )
                const byId = new Map(rows.map((row) => [row.content_id, row]))
                const pendingDrain = rows.some(
                    (row) => Number(row.revision) > Number(row.indexed_revision),
                )
                if (pendingDrain) {
                    await this.drainQdrantSync()
                }
                const allIndexed = uniqueIds.every((id) => {
                    const row = byId.get(id)
                    return (
                        row &&
                        Number(row.indexed_revision) > 0 &&
                        Number(row.indexed_revision) >= Number(row.revision)
                    )
                })
                if (allIndexed) return
                await sleep(500)
            }
            // One final drain before returning; PDFs or pages still indexing in
            // the background will finish asynchronously.
            await this.drainQdrantSync().catch(() => null)
        },
    }
}

export async function seedNamespace(namespace, options = {}) {
    const home = path.join(e2eRoot, namespace)
    const infoFile = path.join(home, 'namespace.json')
    if (!existsSync(infoFile)) {
        throw new Error(`Namespace ${namespace} does not exist.`)
    }
    const status = namespaceSeedStatus(home)
    if (!status.ready) {
        throw new Error(
            `Namespace ${namespace} cannot be seeded: missing ${status.missing.join(', ')} in provider-keys.env.`,
        )
    }

    const info = JSON.parse(await readFile(infoFile, 'utf8'))
    const env = parseEnvFile(await readFile(info.envFile, 'utf8'))
    const catalog = loadSeedCatalog()
    const hash = seedCatalogHash(catalog)
    const seedFile = path.join(home, 'seed.json')
    const log = (line) => {
        if (!options.quiet) process.stdout.write(`[e2e-seed] ${line}\n`)
    }

    return withSeedLock(home, async () => {
        let existing = null
        if (!options.reseed && existsSync(seedFile)) {
            try {
                const parsed = JSON.parse(await readFile(seedFile, 'utf8'))
                if (
                    parsed?.version === catalog.version &&
                    parsed?.catalogHash === hash
                ) {
                    existing = parsed
                }
            } catch {
                // Corrupt file; re-seed below.
            }
        }

        // `up` and `seed` seed every preset, including those marked `lazy`:
        // a slow preset (PDF ingestion, sixteen pages) seeded on first use
        // inside a test spends that test's timeout.
        const requestedPresets = options.presets?.length
            ? options.presets
            : Object.keys(catalog.presets)

        for (const name of requestedPresets) {
            if (!catalog.presets[name]) {
                throw new Error(`Unknown seed preset "${name}".`)
            }
        }

        const missingPresets = requestedPresets.filter(
            (name) => !existing?.presets?.[name],
        )
        if (missingPresets.length === 0 && existing) {
            log(`Namespace ${namespace} already seeded (${hash})`)
            return existing
        }

        const started = Date.now()
        const api = createApiClient(info, env)
        const presetsData = existing ? { ...existing.presets } : {}
        const savedByUrl = new Map()

        // Reuse already-saved pages from existing presets in this namespace
        // so lazy presets or incremental seeds do not re-fetch URLs.
        for (const preset of Object.values(presetsData)) {
            for (const page of preset.pages ?? []) {
                if (page.requestedUrl) savedByUrl.set(page.requestedUrl, page)
                if (page.url) savedByUrl.set(page.url, page)
            }
        }

        const webContentIdsToVerify = new Set()

        log(
            `Seeding ${missingPresets.length} preset(s) in ${namespace}: ${missingPresets.join(', ')}`,
        )

        for (const presetName of missingPresets) {
            const def = catalog.presets[presetName]
            const { account, accessToken } = await api.createReadyAccount(
                def.name ?? `E2E Seeded ${presetName}`,
                presetName,
            )

            const pages = []
            const pagesToAttach = []
            const pageUrls = def.pages ?? []
            const hasUnsaved = pageUrls.some((url) => !savedByUrl.has(url))

            if (!hasUnsaved && pageUrls.length > 0) {
                for (const url of pageUrls) {
                    const cached = savedByUrl.get(url)
                    pages.push({
                        id: cached.id,
                        url: cached.url,
                        requestedUrl: url,
                        title: cached.title,
                    })
                    pagesToAttach.push(cached)
                }
                await api.attachLibraryRows(account.id, pagesToAttach)
            } else {
                for (const url of pageUrls) {
                    const existingPage = savedByUrl.get(url)
                    if (existingPage) {
                        pages.push({
                            id: existingPage.id,
                            url: existingPage.url,
                            requestedUrl: url,
                            title: existingPage.title,
                        })
                        // Keep save order sequential when mixing new & existing.
                        await api.attachLibraryRows(account.id, [existingPage])
                    } else {
                        const saved = await api.savePage(accessToken, url)
                        if (/\/pdf\/|\.pdf(?:$|\?)/i.test(url)) {
                            saved.title = await api.waitForPdfIngestionTitle(
                                saved.id,
                                saved.title,
                            )
                        }
                        savedByUrl.set(url, saved)
                        savedByUrl.set(saved.url, saved)
                        pages.push(saved)
                    }
                }
            }

            const pageByUrl = new Map()
            for (const page of pages) {
                pageByUrl.set(page.requestedUrl, page)
                pageByUrl.set(page.url, page)
                if (!/\/pdf\/|\.pdf(?:$|\?)/i.test(page.requestedUrl)) {
                    webContentIdsToVerify.add(page.id)
                }
            }

            const tags = []
            const tagByName = new Map()
            for (const tagDef of def.tags ?? []) {
                const contentIds = (tagDef.urls ?? []).map((url) => {
                    const page = pageByUrl.get(url)
                    if (!page) {
                        throw new Error(
                            `Seed preset "${presetName}" tag "${tagDef.name}" references unsaved URL ${url}.`,
                        )
                    }
                    return page.id
                })
                const createdTag = await api.createTag(
                    accessToken,
                    account.id,
                    tagDef.name,
                    contentIds,
                )
                tags.push(createdTag)
                tagByName.set(createdTag.name, createdTag)
            }

            const notes = []
            for (const noteDef of def.notes ?? []) {
                const page = pageByUrl.get(noteDef.url)
                if (!page) {
                    throw new Error(
                        `Seed preset "${presetName}" note references unsaved URL ${noteDef.url}.`,
                    )
                }
                notes.push(
                    await api.addNote(accessToken, page.id, noteDef.text),
                )
            }

            const views = []
            for (const viewDef of def.views ?? []) {
                let rule
                if (viewDef.tag) {
                    const tag = tagByName.get(viewDef.tag)
                    if (!tag) {
                        throw new Error(
                            `Seed preset "${presetName}" view "${viewDef.title}" references unknown tag "${viewDef.tag}".`,
                        )
                    }
                    rule = { type: 'tag', tagId: tag.id }
                } else if (viewDef.query) {
                    rule = { type: 'query', text: viewDef.query }
                } else {
                    rule = { type: 'library' }
                }
                views.push(await api.createView(accessToken, viewDef.title, rule))
            }

            presetsData[presetName] = {
                account,
                pages,
                tags,
                notes,
                views,
            }
        }

        // Wait until all seeded web pages are indexed in Qdrant and all
        // attached user_ids payloads are synced.
        await api.waitForQdrantIndexed([...webContentIdsToVerify])
        await api.drainQdrantSync().catch(() => null)

        const result = {
            version: catalog.version,
            catalogHash: hash,
            seededAt: new Date().toISOString(),
            presets: presetsData,
        }
        const tmpFile = `${seedFile}.tmp.${process.pid}`
        await writeFile(tmpFile, `${JSON.stringify(result, null, 4)}\n`, {
            mode: 0o600,
        })
        await rename(tmpFile, seedFile)
        log(
            `Seeded ${missingPresets.length} preset(s) in ${((Date.now() - started) / 1000).toFixed(1)} s`,
        )
        return result
    })
}

async function main() {
    const argv = process.argv.slice(2)
    let namespace = null
    let reseed = false
    const presets = []
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i]
        if (arg === '--reseed') reseed = true
        else if (arg === '--preset') {
            presets.push(argv[i + 1])
            i += 1
        } else if (!arg.startsWith('--') && !namespace) {
            namespace = arg
        }
    }
    if (!namespace) {
        process.stderr.write(
            'Usage: node testing/e2e/scripts/seed-namespace.mjs <namespace> [--reseed] [--preset <name>]\n',
        )
        process.exitCode = 1
        return
    }
    await seedNamespace(namespace, {
        reseed,
        presets: presets.length ? presets : undefined,
    })
}

if (
    process.argv[1] &&
    path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    main().catch((error) => {
        process.stderr.write(`[e2e-seed] ${error.message}\n`)
        process.exitCode = 1
    })
}
