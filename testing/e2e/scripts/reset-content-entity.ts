#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'

import { createClient } from '@supabase/supabase-js'

import { getContentIdForUrl } from '../../../common/src/features/page-interactions/utils.ts'
import { assertLocalTestTarget } from '../../../common/src/features/testing/database.ts'
import { PersistenceVerificationStorage } from './persistence-verification-storage.ts'

const type = requiredArgument('content-type')
const sourceUrl = optionalArgument('source-url')
const externalId =
    optionalArgument('external-id') ??
    (sourceUrl ? getContentIdForUrl(sourceUrl) : undefined) ??
    requiredArgument('external-id')
const artifactPath = requiredArgument('artifact')

async function main(): Promise<void> {
    const report =
        process.env.UI_E2E_DEPLOYED_ENVIRONMENT === 'true'
            ? deployedResetReport()
            : await resetLocalContentEntity()
    fs.mkdirSync(path.dirname(artifactPath), {
        recursive: true,
    })
    fs.writeFileSync(artifactPath, `${JSON.stringify(report, null, 2)}\n`)
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (!report.passed) process.exitCode = 1
}

async function resetLocalContentEntity(): Promise<ResetReport> {
    const url = requiredEnvironment('UI_E2E_MEMEX_URL')
    const serviceRoleKey = requiredEnvironment(
        'UI_E2E_MEMEX_SERVICE_ROLE_KEY',
    )
    assertLocalTestTarget(url)
    const db = createClient(url, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
    })
    const testUserId =
        await new PersistenceVerificationStorage().resolveUserId()
    const { data: entities, error: entityError } = await db
        .from('content_entities')
        .select('id,user_id')
        .eq('type', type)
        .eq('external_id', externalId)
    if (entityError) throw entityError

    const entityIds = (entities ?? []).map((entity) => entity.id)
    const { data: libraryEntries, error: libraryError } = entityIds.length
        ? await db
              .from('user_content_entities')
              .select('content_id,user_id')
              .in('content_id', entityIds)
        : { data: [], error: null }
    if (libraryError) throw libraryError

    const ownerUserIds = new Set(
        (entities ?? [])
            .map((entity) => entity.user_id)
            .filter((userId): userId is string => typeof userId === 'string'),
    )
    const linkedUserIds = new Set(
        (libraryEntries ?? []).map((entry) => entry.user_id),
    )
    const unsafeUserIds = new Set(
        [...ownerUserIds, ...linkedUserIds].filter(
            (userId) => userId !== testUserId,
        ),
    )

    if (unsafeUserIds.size > 0) {
        return {
            schemaVersion: 'ui-e2e.content-entity-reset/v1',
            mode: 'local',
            type,
            externalId,
            testUserId,
            checkedEntityIds: entityIds,
            ownerUserIds: [...ownerUserIds].sort(),
            linkedUserIds: [...linkedUserIds].sort(),
            unsafeUserIds: [...unsafeUserIds].sort(),
            deletedEntityIds: [],
            postDeleteEntityCount: entityIds.length,
            resetAt: new Date().toISOString(),
            passed: false,
            error: `Refusing to delete ${type}:${externalId}: it is owned or saved by another user`,
        }
    }

    const { data: deleted, error: deleteError } = entityIds.length
        ? await db
              .from('content_entities')
              .delete()
              .in('id', entityIds)
              .select('id')
        : { data: [], error: null }
    if (deleteError) throw deleteError

    const { data: remaining, error: remainingError } = await db
        .from('content_entities')
        .select('id')
        .eq('type', type)
        .eq('external_id', externalId)
    if (remainingError) throw remainingError

    return {
        schemaVersion: 'ui-e2e.content-entity-reset/v1',
        mode: 'local',
        type,
        externalId,
        testUserId,
        checkedEntityIds: entityIds,
        ownerUserIds: [...ownerUserIds].sort(),
        linkedUserIds: [...linkedUserIds].sort(),
        unsafeUserIds: [],
        deletedEntityIds: (deleted ?? []).map((entity) => entity.id),
        postDeleteEntityCount: remaining?.length ?? 0,
        resetAt: new Date().toISOString(),
        passed: (remaining?.length ?? 0) === 0,
    }
}

function deployedResetReport(): ResetReport {
    const raw = requiredEnvironment('UI_E2E_CONTROLLER_CONTENT_ENTITY_RESETS')
    const resets = JSON.parse(raw) as unknown
    if (!Array.isArray(resets)) {
        throw new Error('Controller content-entity reset evidence is invalid')
    }
    const reset = resets.find(
        (entry): entry is ControllerResetEvidence =>
            Boolean(entry) &&
            typeof entry === 'object' &&
            (entry as Record<string, unknown>).type === type &&
            (entry as Record<string, unknown>).externalId === externalId,
    )
    if (!reset) {
        throw new Error(
            `The production controller did not reset ${type}:${externalId} before this test`,
        )
    }
    return {
        schemaVersion: 'ui-e2e.content-entity-reset/v1',
        mode: 'production-controller',
        type,
        externalId,
        deletedEntityIds: reset.deletedEntityIds,
        postDeleteEntityCount: reset.postDeleteEntityCount,
        resetAt: reset.resetAt,
        unsafeUserIds: reset.unsafeUserIds,
        error: reset.error,
        passed: reset.passed === true && reset.postDeleteEntityCount === 0,
    }
}

interface ControllerResetEvidence {
    type: string
    externalId: string
    deletedEntityIds: string[]
    postDeleteEntityCount: number
    resetAt: string
    passed: boolean
    unsafeUserIds?: string[]
    error?: string
}

interface ResetReport extends ControllerResetEvidence {
    schemaVersion: 'ui-e2e.content-entity-reset/v1'
    mode: 'local' | 'production-controller'
    testUserId?: string
    checkedEntityIds?: string[]
    ownerUserIds?: string[]
    linkedUserIds?: string[]
    unsafeUserIds?: string[]
    error?: string
    passed: boolean
}

function requiredArgument(name: string): string {
    const prefix = `--${name}=`
    const value = process.argv.find((argument) => argument.startsWith(prefix))
    if (!value || value.slice(prefix.length).trim().length === 0) {
        throw new Error(`--${name} is required`)
    }
    return value.slice(prefix.length)
}

function optionalArgument(name: string): string | undefined {
    const prefix = `--${name}=`
    const value = process.argv.find((argument) => argument.startsWith(prefix))
    const resolved = value?.slice(prefix.length).trim()
    return resolved || undefined
}

function requiredEnvironment(name: string): string {
    const value = process.env[name]?.trim()
    if (!value) throw new Error(`${name} is required`)
    return value
}

await main()
