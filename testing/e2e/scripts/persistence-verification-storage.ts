import { createClient } from '@supabase/supabase-js'

import { assertLocalTestTarget } from '../../../common/src/features/testing/database.ts'
import type { DiagnosticFilter } from '../src/production-diagnostics/contracts.js'
import {
    optionalDiagnosticsGateway,
    queryProductionDiagnostics,
    readDiagnosticCapabilities,
} from '../src/production-worker/diagnostics-gateway.js'

const diagnosticRelations: Record<string, string> = {
    content_entities: 'content_entities',
    content_processing_requests: 'content_processing',
    user_content_entities: 'user_library_items',
    user_tags: 'user_tags',
    user_content_entity_tags: 'content_tags',
    ui_e2e_image_enrichment_readiness: 'image_enrichment',
}

export class PersistenceVerificationStorage {
    private readonly gateway
    private readonly db

    constructor(private readonly environment = process.env) {
        this.gateway = optionalDiagnosticsGateway({
            UI_REPAIR_DIAGNOSTICS_GATEWAY_URL:
                environment.UI_E2E_DIAGNOSTICS_GATEWAY_URL,
            UI_REPAIR_DIAGNOSTICS_GATEWAY_TOKEN:
                environment.UI_E2E_DIAGNOSTICS_GATEWAY_TOKEN,
        })
        if (this.gateway) {
            if (environment.UI_E2E_MEMEX_SERVICE_ROLE_KEY) {
                throw new Error(
                    'Diagnostics verification must not receive a service-role key',
                )
            }
            return
        }
        if (environment.UI_E2E_DEPLOYED_ENVIRONMENT === 'true') {
            throw new Error(
                'Deployed persistence verification requires the read-only diagnostics gateway',
            )
        }
        const url = environment.UI_E2E_MEMEX_URL
        const key = environment.UI_E2E_MEMEX_SERVICE_ROLE_KEY
        if (!url || !key) {
            throw new Error(
                'Configure the diagnostics gateway or the managed local UI E2E environment',
            )
        }
        assertLocalTestTarget(url)
        this.db = createClient(url, key, {
            auth: { persistSession: false, autoRefreshToken: false },
        })
    }

    async resolveUserId(): Promise<string> {
        if (this.environment.UI_E2E_USER_ID)
            return this.environment.UI_E2E_USER_ID
        if (!this.db) {
            throw new Error(
                'Diagnostics verification requires UI_E2E_USER_ID for the authenticated E2E profile',
            )
        }
        const { data, error } = await this.db.auth.admin.listUsers({
            page: 1,
            perPage: 1000,
        })
        if (error) throw error
        const email = this.environment.UI_E2E_USER_EMAIL
        const candidates = data.users
            .filter((user) =>
                email
                    ? user.email === email
                    : user.email?.startsWith('add-web-01-openhands'),
            )
            .sort((left, right) =>
                right.created_at.localeCompare(left.created_at),
            )
        if (!candidates[0])
            throw new Error(
                'Could not resolve the authenticated E2E profile; set UI_E2E_USER_ID or UI_E2E_USER_EMAIL',
            )
        return candidates[0].id
    }

    async readUserContentRoots<T extends { id: string }>(
        userId: string,
        columns: string[],
        filters: DiagnosticFilter[],
    ): Promise<T[]> {
        const libraryEntries = await this.readRows<{ content_id: string }>(
            'user_content_entities',
            ['content_id'],
            [{ column: 'user_id', operator: 'eq', value: userId }],
        )
        const libraryIdBatches: string[][] = []
        for (let offset = 0; offset < libraryEntries.length; offset += 20) {
            libraryIdBatches.push(
                libraryEntries
                    .slice(offset, offset + 20)
                    .map((entry) => entry.content_id),
            )
        }
        const [owned, ...savedBatches] = await Promise.all([
            this.readRows<T>('content_entities', columns, [
                ...filters,
                { column: 'user_id', operator: 'eq', value: userId },
            ]),
            ...libraryIdBatches.map((ids) =>
                this.readRows<T>('content_entities', columns, [
                    ...filters,
                    {
                        column: 'id',
                        operator: 'in',
                        value: ids,
                    },
                ]),
            ),
        ])
        return [
            ...new Map(
                [...owned, ...savedBatches.flat()].map((row) => [row.id, row]),
            ).values(),
        ]
    }

    async readRows<T>(
        relation: string,
        columns: string[],
        filters: DiagnosticFilter[],
    ): Promise<T[]> {
        if (this.gateway) {
            const alias = diagnosticRelations[relation]
            const capabilities = await readDiagnosticCapabilities(this.gateway)
            const policy = alias ? capabilities.relations[alias] : undefined
            if (
                !policy ||
                columns.some((column) => !policy.columns.includes(column)) ||
                filters.some(
                    (filter) => !policy.filterColumns.includes(filter.column),
                )
            ) {
                throw new Error(
                    `Diagnostics capability unavailable for ${relation}: required columns ${columns.join(', ')} and filters ${filters.map((filter) => filter.column).join(', ')}. Persistence assertions cannot be skipped.`,
                )
            }
            const result = await queryProductionDiagnostics(this.gateway, {
                relation: alias!,
                columns,
                filters,
                limit: policy.maxRows,
            })
            if (
                !result ||
                typeof result !== 'object' ||
                !('rows' in result) ||
                !Array.isArray(result.rows)
            )
                throw new Error('Invalid diagnostics row response')
            if (result.rows.length >= policy.maxRows)
                throw new Error(
                    `Diagnostics result for ${relation} may be truncated; cannot establish complete persistence evidence`,
                )
            return result.rows as T[]
        }
        if (!this.db)
            throw new Error('Persistence verification is not configured')
        let query = this.db.from(relation).select(columns.join(','))
        for (const filter of filters) {
            if (filter.operator === 'eq')
                query = query.eq(filter.column, filter.value)
            else if (filter.operator === 'in' && Array.isArray(filter.value))
                query = query.in(filter.column, filter.value)
            else
                throw new Error(
                    `Unsupported persistence filter: ${filter.operator}`,
                )
        }
        const { data, error } = await query
        if (error) throw error
        return (data ?? []) as T[]
    }

    async readStorageObject(
        bucket: string,
        storagePath: string,
    ): Promise<Uint8Array> {
        if (!this.db) {
            throw new Error(
                'Storage object verification requires the managed local UI E2E environment',
            )
        }
        const { data, error } = await this.db.storage
            .from(bucket)
            .download(storagePath)
        if (error) throw error
        if (!data) {
            throw new Error(`Storage object ${bucket}/${storagePath} was empty`)
        }
        return new Uint8Array(await data.arrayBuffer())
    }
}
