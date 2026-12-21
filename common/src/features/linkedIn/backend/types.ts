import type { LinkedInContentEntity } from '@app/common/features/page-interactions/types'

export type SaveLinkedInPostInput = {
    url: string
    waitForIndexing?: boolean
}

export interface SaveLinkedInPostOutput {
    entity: LinkedInContentEntity
}
