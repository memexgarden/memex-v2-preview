import type {
    CommonJson,
    CommonDataClient,
} from '@app/common/storage/database-client-types'

type UnknownRecord = Record<string, unknown>

export interface ObsidianPullImportStorageRule {
    ruleId: string
    ruleOrder: number
    contentTypes: string[]
}

export interface PollObsidianImportsParams {
    sinceUpdatedAt: string
    rules: ObsidianPullImportStorageRule[]
    limit: number
}

export interface ObsidianPullImportStorageInterface {
    pollImports(params: PollObsidianImportsParams): Promise<unknown>
    loadTagNames(tagIds: string[]): Promise<string[]>
}

export class ObsidianPullImportStorage implements ObsidianPullImportStorageInterface {
    constructor(private readonly databaseClient: CommonDataClient) {}

    async pollImports(params: PollObsidianImportsParams): Promise<unknown> {
        const { data, error } = await this.databaseClient.rpc(
            'memex_poll_obsidian_imports',
            {
                p_since_updated_at: params.sinceUpdatedAt,
                p_rules: params.rules as unknown as CommonJson,
                p_limit: params.limit,
            },
        )

        if (error != null) {
            throw error
        }

        return data
    }

    async loadTagNames(tagIds: string[]): Promise<string[]> {
        const { data, error } = await this.databaseClient
            .from('user_tags')
            .select('id,name')
            .in('id', tagIds)

        if (error != null) {
            throw error
        }

        const tagNamesById = new Map<string, string>()
        for (const row of Array.isArray(data) ? data : []) {
            if (!isRecord(row)) {
                continue
            }

            const id = normalizeString(row.id)
            const name = normalizeString(row.name)
            if (id && name) {
                tagNamesById.set(id, name)
            }
        }

        return tagIds
            .map((tagId) => tagNamesById.get(tagId) ?? '')
            .filter(Boolean)
    }
}

function normalizeString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

function isRecord(value: unknown): value is UnknownRecord {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}
