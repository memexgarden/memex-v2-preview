import {
    type ContentTypeRenderParams,
    type ContentTypeRenderSpec,
} from './render-spec'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ChatThreadEntity } from '@app/common/features/page-interactions/types'
import { getChatThreadPreviewText } from '../utils/safe-content'
import { HighlightedText } from '../result-cards/utils'
import type { ResultCardViewMode } from '../result-cards/logic'
import { ResultCardTitleRow } from './web'
import { getChatThreadFirstMessageReferenceContentId } from '../result-cards/utils/top-level-helpers'
import { ChatThreadReferencePreview } from './chat-thread-reference-preview'
import { applyAdaptiveTextBodyShrink } from './render-spec'
import { MessagesSquareIcon } from '@/features/icons'

export const ChatThreadContent = ({
    entity,
    query = '',
    isCompact = false,
    viewMode,
}: {
    entity: ChatThreadEntity
    query?: string
    isCompact?: boolean
    viewMode?: ResultCardViewMode
}) => {
    const firstMessage = getChatThreadPreviewText(entity)
    return (
        <>
            <ResultCardTitleRow
                viewMode={viewMode}
                icon={<MessagesSquareIcon size="16px" className="shrink-0" />}
            >
                <HighlightedText
                    text={entity.title || 'Chat Thread'}
                    query={query}
                />
            </ResultCardTitleRow>
            <div className="result-card-text-section">
                {
                    <div
                        className={cn(
                            'text-base text-muted-foreground block overflow-visible',
                            false,
                            cn('wrap-anywhere', 'break-words'),
                            false,
                            false,
                            false,
                            cn(isCompact === false && 'block overflow-visible'),
                        )}
                        data-result-card-description="true"
                    >
                        {firstMessage && (
                            <HighlightedText
                                text={firstMessage || ''}
                                query={query}
                            />
                        )}
                    </div>
                }
            </div>
        </>
    )
}
export const renderChatThreadResultCardContent = (
    params: ContentTypeRenderParams,
): ContentTypeRenderSpec => {
    const threadEntity = params.entity as ChatThreadEntity
    const referenceContentId =
        getChatThreadFirstMessageReferenceContentId(threadEntity)
    const spec: ContentTypeRenderSpec = {
        media: (
            <ChatThreadReferencePreview
                contentId={referenceContentId ?? undefined}
                bgModules={params.bgModules}
                runtimeConfig={params.runtimeConfig}
            />
        ),
    }
    applyAdaptiveTextBodyShrink(spec, params)
    // The card passes no text body ref, so its text body never overflows.
    spec.pretextTextBody = { kind: 'never-clamped' }
    if (params.props.overrideChatThreadClick === true) {
        spec.cardOnClick = params.initialCardOnClick
    } else {
        spec.cardOnClick = (event) =>
            params.openChatThread({
                event,
                agentSessionId: threadEntity.id,
            })
    }
    spec.children = ({ isCompact }) => (
        <ChatThreadContent
            entity={threadEntity}
            query={params.query}
            isCompact={isCompact}
            viewMode={params.viewMode}
        />
    )
    return spec
}
