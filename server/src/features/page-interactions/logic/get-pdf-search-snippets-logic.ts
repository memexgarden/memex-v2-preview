import type {
    GetPdfSearchSnippetsInput,
    GetPdfSearchSnippetsOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'

export class GetPdfSearchSnippetsLogic {
    constructor(
        private readonly deps: {
            storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'>
        },
    ) {}

    async execute({
        input,
        userId,
    }: {
        input: GetPdfSearchSnippetsInput
        userId: string | null
    }): Promise<GetPdfSearchSnippetsOutput> {
        if (!userId) {
            throw new Error('User ID is required')
        }

        return {
            snippetsByContentId:
                await this.deps.storage.pageInteractions.getPdfSearchSnippets(
                    input,
                    { user_id: userId },
                ),
        }
    }
}
