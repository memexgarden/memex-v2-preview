import { Logic } from '@app/common/features/core/logic/logic'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { SearchChunkContext } from '@app/common/features/cloud-functions/services/types'
import type { ExternalReferenceSearchRequest } from '@/features/editor/types'
import type { ExtUIContextType } from '@/ui-scripts/types'

type ReferenceSearchOverlayDeps = {
    events: Pick<ExtUIContextType['events'], 'emitDetached'>
}

export class ReferenceSearchOverlayLogic extends Logic<
    ReferenceSearchOverlayDeps,
    { filterSidebarHost: HTMLDivElement | null; isFilterSidebarOpen: boolean }
> {
    constructor(deps: ReferenceSearchOverlayDeps) {
        super({
            deps,
            initialState: {
                filterSidebarHost: null,
                isFilterSidebarOpen: false,
            },
        })
    }

    setFilterSidebarHost = (filterSidebarHost: HTMLDivElement | null): void =>
        this.setState({ filterSidebarHost })

    toggleFilterSidebar = (): void =>
        this.setState({
            isFilterSidebarOpen: !this.state.isFilterSidebarOpen,
        })

    handleSelect = ({
        entity,
        request,
    }: {
        entity: ContentEntity & { searchChunkContext?: SearchChunkContext }
        request: ExternalReferenceSearchRequest
    }): void => {
        this.deps.events.emitDetached({
            type: 'editorCommandRequested',
            target: 'editor',
            routing: 'last-active-editor',
            editorId: request.editorId,
            operations: [
                {
                    type: 'insertReference',
                    contentEntityId: entity.id,
                    contentEntity: entity,
                    searchChunkContext: entity.searchChunkContext
                        ? JSON.stringify(entity.searchChunkContext)
                        : undefined,
                },
                {
                    type: 'focus',
                    mode: 'focusWithoutHostScroll',
                    force: true,
                },
            ],
        })
    }
}
