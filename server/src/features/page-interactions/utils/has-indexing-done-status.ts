import { INDEXING_DONE_STATUS } from './save-content-entity-shared'

export function hasIndexingDoneStatus(value: unknown): boolean {
    return (
        (value as { status?: unknown } | null | undefined)?.status ===
        INDEXING_DONE_STATUS
    )
}
