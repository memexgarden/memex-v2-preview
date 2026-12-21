import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import type { ResultTemplateSettings } from '@app/common/features/result-templates'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { SearchResultEntity } from '../search-container/logic'
import { MEMEX_RESULT_CARD_DRAG_MIME_TYPE } from '@/utils/obsidian-result-card-contract'
import { lazyResultCardTransfer } from '@/ui-scripts/lazy-ui-modules'
import { getEntityShareTitle } from '@/utils/content-entity'
import {
    SEARCH_RESULT_DRAG_MIME_TYPE,
    serializeSearchResultDragPayload,
} from '@/features/tag-picker/drag-drop'
import { createResultCardDragImage } from './card-event-targets'
import { getEntityShareUrl } from './result-card-references'
import type { CardDragEvent } from './shell-event-types'

export function populateResultCardDragTransfer(params: {
    event: CardDragEvent<HTMLDivElement>
    entity: SearchResultEntity
    isObsidianHostedSurface: boolean
    runtimeConfig: ImageUrlRuntimeConfig | undefined
    transferInput: {
        userId: string | undefined
        tagEntitiesById: Record<string, TagEntity>
        contentEntitiesById: Record<string, ContentEntity>
        referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
        resultTemplateSettings: ResultTemplateSettings
    }
    onPreloadError: (error: unknown) => void
}): void {
    const { event } = params

    event.dataTransfer.setData(
        'application/x-memex-reference',
        JSON.stringify({ contentId: params.entity.id }),
    )
    event.dataTransfer.setData(
        SEARCH_RESULT_DRAG_MIME_TYPE,
        serializeSearchResultDragPayload({
            type: 'search-result',
            contentId: params.entity.id,
        }),
    )

    const transferModule = lazyResultCardTransfer.getLoaded()
    if (transferModule != null) {
        const resultCardTransferData =
            transferModule.buildObsidianResultCardTransferData(
                {
                    entity: params.entity,
                    ...params.transferInput,
                },
                params.runtimeConfig,
            )
        const formattedMarkdown = resultCardTransferData.markdown
        if (params.isObsidianHostedSurface && formattedMarkdown?.trim()) {
            event.dataTransfer.setData(
                MEMEX_RESULT_CARD_DRAG_MIME_TYPE,
                formattedMarkdown,
            )
        }
        event.dataTransfer.setData(
            'text/plain',
            resultCardTransferData.plainText,
        )
    } else {
        void lazyResultCardTransfer.load().catch(params.onPreloadError)
        event.dataTransfer.setData(
            'text/plain',
            getEntityShareUrl({
                entity: params.entity,
                runtimeConfig: params.runtimeConfig,
                userId: params.transferInput.userId,
                getParentEntity: (id) =>
                    params.transferInput.contentEntitiesById[id],
            }) ??
                getEntityShareTitle(params.entity) ??
                params.entity.id,
        )
    }
    event.dataTransfer.effectAllowed = 'copy'

    const dragImage = createResultCardDragImage(
        params.entity,
        params.runtimeConfig,
    )
    document.body.appendChild(dragImage)
    event.dataTransfer.setDragImage(dragImage, -60, -20)

    setTimeout(() => {
        if (dragImage.parentNode === document.body) {
            document.body.removeChild(dragImage)
        }
    }, 0)
}
