#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'

import { getContentIdForUrl } from '../../../common/src/features/page-interactions/utils.ts'
import { isPersistedContentEntityType } from '../../../common/src/features/page-interactions/content-entity-types.ts'
import { PersistenceVerificationStorage } from './persistence-verification-storage.ts'

const sourceUrl = requiredArgument('source-url')
const expectedContentType = requiredArgument('expected-content-type')
const expectedContentId = optionalArgument('expected-content-id')
const artifactPath = optionalArgument('artifact')
const baselineArtifactPath = optionalArgument('baseline-artifact')
const captureBaseline = process.argv.includes('--capture-baseline')
const expectedXSaveType = optionalArgument('expected-x-save-type')

async function main(): Promise<void> {
    if (!isPersistedContentEntityType(expectedContentType)) {
        throw new Error(
            `Unsupported expected content type: ${expectedContentType}`,
        )
    }

    const storage = new PersistenceVerificationStorage()
    const userId = await storage.resolveUserId()
    const expectedExternalId =
        optionalArgument('expected-external-id') ??
        getContentIdForUrl(sourceUrl)
    const baseline = baselineArtifactPath
        ? JSON.parse(fs.readFileSync(baselineArtifactPath, 'utf8'))
        : null
    if (captureBaseline && baselineArtifactPath) {
        throw new Error(
            'Use either --capture-baseline or --baseline-artifact, not both',
        )
    }
    const timeoutMs = Number(
        process.env.UI_E2E_CONTENT_VERIFY_TIMEOUT_MS ?? 60_000,
    )
    const deadline = Date.now() + (captureBaseline ? 0 : timeoutMs)

    let contentEntities: ContentEntityRow[] = []
    let libraryEntries: UserContentEntityRow[] = []
    let enabledXSaveTypes: string[] = []
    do {
        contentEntities = await storage.readUserContentRoots<ContentEntityRow>(
            userId,
            [
                'id',
                'type',
                'external_id',
                'user_id',
                'created_at',
                'updated_at',
            ],
            [
                { column: 'type', operator: 'eq', value: expectedContentType },
                {
                    column: 'external_id',
                    operator: 'eq',
                    value: expectedExternalId,
                },
                ...(expectedContentId
                    ? [
                          {
                              column: 'id',
                              operator: 'eq' as const,
                              value: expectedContentId,
                          },
                      ]
                    : []),
            ],
        )

        const contentIds = contentEntities.map((entity) => entity.id)
        if (contentIds.length > 0) {
            libraryEntries = await storage.readRows<UserContentEntityRow>(
                'user_content_entities',
                ['id', 'user_id', 'content_id', 'created_at'],
                [
                    { column: 'user_id', operator: 'eq', value: userId },
                    { column: 'content_id', operator: 'in', value: contentIds },
                ],
            )
        }

        if (expectedXSaveType) {
            const settingsRows = await storage.readRows<{ settings: unknown }>(
                'user_profiles',
                ['settings'],
                [{ column: 'id', operator: 'eq', value: userId }],
            )
            enabledXSaveTypes = enabledXSaveTypesFromSettings(
                settingsRows[0]?.settings,
            )
        }

        const hasCurrentLibraryEntry = hasCurrentActionLibraryEntry(
            libraryEntries,
            baseline,
        )
        if (
            captureBaseline ||
            (contentEntities.length > 0 &&
                libraryEntries.length > 0 &&
                hasCurrentLibraryEntry &&
                (!expectedXSaveType ||
                    enabledXSaveTypes.includes(expectedXSaveType)))
        ) {
            break
        }
        await delay(500)
    } while (Date.now() < deadline)

    const hasCurrentLibraryEntry = hasCurrentActionLibraryEntry(
        libraryEntries,
        baseline,
    )

    const report = {
        schemaVersion: 'ui-e2e.dashboard-content-storage-verification/v1',
        mode: captureBaseline ? 'baseline' : 'verify',
        passed: captureBaseline
            ? true
            : contentEntities.length > 0 &&
              libraryEntries.length > 0 &&
              hasCurrentLibraryEntry &&
              (!expectedXSaveType ||
                  enabledXSaveTypes.includes(expectedXSaveType)),
        sourceUrl,
        expectedContentType,
        expectedExternalId,
        expectedContentId: expectedContentId ?? null,
        baselineArtifactPath: baselineArtifactPath ?? null,
        hasCurrentLibraryEntry,
        expectedXSaveType: expectedXSaveType ?? null,
        enabledXSaveTypes,
        userId,
        contentEntities,
        libraryEntries,
    }
    writeReport(report)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (!report.passed) process.exitCode = 1
}

function enabledXSaveTypesFromSettings(settings: unknown): string[] {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        return []
    }
    const xIntegration = (settings as Record<string, unknown>).xIntegration
    if (
        !xIntegration ||
        typeof xIntegration !== 'object' ||
        Array.isArray(xIntegration)
    ) {
        return []
    }
    const enabledSaveTypes = (xIntegration as Record<string, unknown>)
        .enabledSaveTypes
    return Array.isArray(enabledSaveTypes)
        ? enabledSaveTypes.filter(
              (value): value is string => typeof value === 'string',
          )
        : []
}

function hasCurrentActionLibraryEntry(
    libraryEntries: UserContentEntityRow[],
    baseline: {
        libraryEntries?: Array<{ id?: unknown; created_at?: unknown }>
    } | null,
): boolean {
    if (!baseline) return true
    const baselineById = new Map(
        (baseline.libraryEntries ?? []).flatMap((entry) =>
            typeof entry.id === 'string'
                ? [[entry.id, entry.created_at] as const]
                : [],
        ),
    )
    return libraryEntries.some((entry) => {
        if (!baselineById.has(entry.id)) return true

        const baselineCreatedAt = baselineById.get(entry.id)
        if (typeof baselineCreatedAt !== 'string') return false

        const baselineTimestamp = Date.parse(baselineCreatedAt)
        const currentTimestamp = Date.parse(entry.created_at)
        return (
            Number.isFinite(baselineTimestamp) &&
            Number.isFinite(currentTimestamp) &&
            currentTimestamp > baselineTimestamp
        )
    })
}

type ContentEntityRow = {
    id: string
    type: string
    external_id: string | null
    user_id: string | null
    created_at: string
    updated_at: string
}

type UserContentEntityRow = {
    id: string
    user_id: string
    content_id: string
    created_at: string
}

function optionalArgument(name: string): string | undefined {
    return process.argv
        .find((argument) => argument.startsWith(`--${name}=`))
        ?.slice(name.length + 3)
}

function requiredArgument(name: string): string {
    const value = optionalArgument(name)
    if (!value) throw new Error(`Missing --${name}=...`)
    return value
}

function writeReport(report: unknown): void {
    if (!artifactPath) return
    fs.mkdirSync(path.dirname(artifactPath), { recursive: true })
    fs.writeFileSync(artifactPath, `${JSON.stringify(report, null, 2)}\n`)
}

function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

try {
    await main()
} catch (error) {
    const report = {
        schemaVersion: 'ui-e2e.dashboard-content-storage-verification/v1',
        passed: false,
        sourceUrl,
        expectedContentType,
        expectedContentId: expectedContentId ?? null,
        baselineArtifactPath: baselineArtifactPath ?? null,
        expectedXSaveType: expectedXSaveType ?? null,
        error:
            error instanceof Error
                ? error.message
                : (JSON.stringify(error, null, 2) ?? String(error)),
    }
    writeReport(report)
    process.stderr.write(`${JSON.stringify(report, null, 2)}\n`)
    process.exitCode = 1
}
