import { Logic } from '@app/common/features/core/logic/logic'
import type { LinkedInContentEntity } from '@app/common/features/page-interactions/types'
import type {
    SaveContentInput,
    SaveContentOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'

export class LinkedInLogic extends Logic<
    Record<string, never>,
    Record<string, never>
> {
    constructor() {
        super({ deps: {}, initialState: {} })
    }

    async savePost(params: {
        url: string
        waitForIndexing?: boolean
        saveContent: (input: SaveContentInput) => Promise<SaveContentOutput>
    }): Promise<LinkedInContentEntity> {
        const { entity } = await params.saveContent({
            data: { type: 'linkedin', url: params.url },
            waitForIndexing: params.waitForIndexing,
        })
        return entity as LinkedInContentEntity
    }
}
