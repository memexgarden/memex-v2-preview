import { Empty } from '@/features/core/ui/coss/empty'
import { EmptyTitle, EmptyDescription } from '@/features/core/ui/coss/empty'
import { cn } from '@/features/core/ui/coss/lib/utils'

import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { ViewerBackend, ViewerBackendRenderProps } from '../../types'

type UnsupportedViewerDocument = {
    contentType: string
}

function getEntityTitle(entity: ContentEntity): string {
    const title = (entity as ContentEntity & { title?: string }).title?.trim()
    if (title) {
        return title
    }

    const url = (entity as ContentEntity & { url?: string }).url?.trim()
    if (url) {
        return url
    }

    return 'Shared content'
}

const UnsupportedDocumentRenderer = ({
    resolvedDocument,
}: ViewerBackendRenderProps<ContentEntity, UnsupportedViewerDocument>) => (
    <div className="min-h-full flex items-center justify-center p-6 bg-background">
        <Empty className="w-full max-w-lg">
            <span>{resolvedDocument.document.contentType}</span>
            <EmptyTitle>{getEntityTitle(resolvedDocument.entity)}</EmptyTitle>
            <EmptyDescription>
                Viewing this content type is currently unsupported in Memex
                Viewer. Notes for this shared item are still available in the
                sidebar.
            </EmptyDescription>
        </Empty>
    </div>
)

export const unsupportedViewerBackend: ViewerBackend<
    ContentEntity,
    UnsupportedViewerDocument
> = {
    key: 'unsupported',
    supportedContentTypes: ['*'],
    capabilities: {
        textHighlights: false,
        areaHighlights: false,
    },
    isFallback: true,
    matches: ({ contentEntity }) =>
        contentEntity != null && contentEntity.type !== 'chatThread',
    resolveDocument: async ({ contentEntity }) => {
        if (!contentEntity || contentEntity.type === 'chatThread') {
            throw new Error('Unsupported viewer content is missing')
        }

        return {
            status: 'resolved',
            resolvedDocument: {
                entity: contentEntity,
                sourceUrl:
                    (contentEntity as ContentEntity & { url?: string }).url ??
                    '',
                document: {
                    contentType: contentEntity.type,
                },
            },
        }
    },
    DocumentRenderer: UnsupportedDocumentRenderer,
}
