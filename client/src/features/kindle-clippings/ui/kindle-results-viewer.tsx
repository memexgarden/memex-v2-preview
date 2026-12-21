import { useEffect, useRef } from 'react'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import {
    Empty,
    EmptyDescription,
    EmptyHeader,
} from '@/features/core/ui/coss/empty'
import { Card } from '@/features/core/ui/coss/card'
import type { KindleClippingsBookExport } from '@app/common/features/kindle-clippings/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { ExtUIContext } from '@/ui-scripts/context-provider'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { UniversalResultCard } from '@/features/search/ui/result-cards'
import type {
    KindleClippingCardEntity,
    KindleResultEntities,
} from '@/features/kindle-clippings/ui/kindle-clippings-tool-landing-logic'
import { KindleResultsToolbar } from '@/features/kindle-clippings/ui/kindle-results-toolbar'

const EMPTY_TAGS = {}

function getKindleBookCardEntity({
    book,
    resultEntities,
}: {
    book: KindleClippingsBookExport
    resultEntities: KindleResultEntities
}): ContentEntity | null {
    const entity = resultEntities.bookEntities[book.clientBookKey]
    if (entity == null) {
        return null
    }
    const coverUrl = book.cover_url?.trim()
    if (coverUrl && entity.cover_url !== coverUrl) {
        return {
            ...entity,
            cover_url: coverUrl,
        }
    }
    return entity
}

function KindleResultCard({
    entity,
    isSelected,
    onClick,
    collapsedTextLines,
    hideMetadataFooter = true,
    contentEntitiesById,
    currentContentEntityId,
    referencesByContentEntityId,
    resultCardContext,
}: {
    entity: ContentEntity
    isSelected?: boolean
    onClick?: () => void
    collapsedTextLines?: number
    hideMetadataFooter?: boolean
    contentEntitiesById: Record<string, ContentEntity>
    currentContentEntityId?: string
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
    resultCardContext: ExtUIContextType
}) {
    return (
        <ExtUIContext.Provider value={resultCardContext}>
            <div>
                <UniversalResultCard
                    entity={entity}
                    currentContentEntityId={currentContentEntityId}
                    contentEntitiesById={contentEntitiesById}
                    referencesByContentEntityId={referencesByContentEntityId}
                    tagEntitiesById={EMPTY_TAGS}
                    query=""
                    viewMode="list"
                    annotationHydrationState="success"
                    disableActions
                    disableClickToExpand
                    hideMetadataFooter={hideMetadataFooter}
                    isSelected={isSelected}
                    onClick={onClick}
                    bookTitleSectionVisibility="always"
                    bookCoverImageSourceMode="resolved"
                    selectOnlyInteractions
                    useExplicitDataOnly
                    context={resultCardContext}
                    collapsedTextLines={collapsedTextLines}
                />
            </div>
        </ExtUIContext.Provider>
    )
}

export function KindleResultsViewer({
    visibleBooks,
    query,
    resultCardContext,
    resultEntities,
    selectedBook,
    selectedBookKey,
    visibleClippingEntities,
    disabled,
    saveButtonLabel = 'Save with Memex',
    hideExportActions = false,
    hideNewAction = false,
    onExportCsvClick,
    onExportJsonClick,
    onNewClick,
    onSaveAndSearchClick,
    onQueryChange,
    onSelectedBookKeyChange,
}: {
    visibleBooks: KindleClippingsBookExport[]
    query: string
    resultCardContext: ExtUIContextType
    resultEntities: KindleResultEntities
    selectedBook: KindleClippingsBookExport | null
    selectedBookKey: string | null
    visibleClippingEntities: KindleClippingCardEntity[]
    disabled?: boolean
    saveButtonLabel?: string
    hideExportActions?: boolean
    hideNewAction?: boolean
    onExportCsvClick: () => void
    onExportJsonClick: () => void
    onNewClick: () => void
    onSaveAndSearchClick: () => void
    onQueryChange: (query: string) => void
    onSelectedBookKeyChange: (bookKey: string) => void
}) {
    const clippingPaneRef = useRef<HTMLDivElement | null>(null)
    const selectedBookClientKey = selectedBook?.clientBookKey
    const selectedBookEntity =
        selectedBook != null
            ? resultEntities.bookEntities[selectedBook.clientBookKey]
            : null
    const selectedBookAuthors = selectedBook?.authors?.join(', ') ?? ''
    // Effect: scrolls the clipping pane DOM node back to the top when another
    // book is selected.
    useEffect(() => {
        if (selectedBookClientKey == null) {
            return
        }
        clippingPaneRef.current?.scrollTo({
            top: 0,
        })
    }, [selectedBookClientKey])
    return (
        <div className="flex flex-col gap-4 border-t pt-4">
            <KindleResultsToolbar
                query={query}
                disabled={disabled}
                saveButtonLabel={saveButtonLabel}
                hideExportActions={hideExportActions}
                hideNewAction={hideNewAction}
                onExportCsvClick={onExportCsvClick}
                onExportJsonClick={onExportJsonClick}
                onNewClick={onNewClick}
                onQueryChange={onQueryChange}
                onSaveAndSearchClick={onSaveAndSearchClick}
            />

            <Card className="min-h-155 md:max-h-190 md:flex-row md:overflow-hidden">
                <div
                    aria-label={'Parsed Kindle books'}
                    className="flex max-h-90 min-h-0 flex-col border-b md:max-h-none md:w-3/10 md:min-w-55 md:shrink-0 md:border-e md:border-b-0"
                >
                    <ScrollArea>
                        <div className="flex flex-col gap-3 p-3">
                            {visibleBooks.map((book) => {
                                const entity = getKindleBookCardEntity({
                                    book,
                                    resultEntities,
                                })
                                if (entity == null) {
                                    return null
                                }
                                return (
                                    <KindleResultCard
                                        key={book.clientBookKey}
                                        entity={entity}
                                        contentEntitiesById={
                                            resultEntities.contentEntitiesById
                                        }
                                        referencesByContentEntityId={
                                            resultEntities.referencesByContentEntityId
                                        }
                                        resultCardContext={resultCardContext}
                                        isSelected={
                                            book.clientBookKey ===
                                            selectedBookKey
                                        }
                                        onClick={() =>
                                            onSelectedBookKeyChange(
                                                book.clientBookKey,
                                            )
                                        }
                                    />
                                )
                            })}
                            {visibleBooks.length === 0 ? (
                                <Empty>
                                    <EmptyHeader>
                                        <EmptyDescription>
                                            No books or highlights match this
                                            search.
                                        </EmptyDescription>
                                    </EmptyHeader>
                                </Empty>
                            ) : null}
                        </div>
                    </ScrollArea>
                </div>

                <div
                    aria-label={'Selected book clippings'}
                    ref={clippingPaneRef}
                    className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 md:overflow-y-auto"
                >
                    {selectedBook ? (
                        <div className="flex shrink-0 flex-col gap-2 border-b pb-3">
                            <h3 className="font-heading text-lg font-semibold text-foreground">
                                {selectedBook.title}
                            </h3>
                            {selectedBookAuthors ? (
                                <div className="text-sm font-medium text-muted-foreground">
                                    {selectedBookAuthors}
                                </div>
                            ) : null}
                            {selectedBook.description ? (
                                <p className="text-sm text-muted-foreground">
                                    {selectedBook.description}
                                </p>
                            ) : null}
                        </div>
                    ) : null}
                    <div className="flex flex-col gap-3">
                        {visibleClippingEntities.map(({ entity }) => (
                            <KindleResultCard
                                key={entity.id}
                                entity={entity}
                                currentContentEntityId={selectedBookEntity?.id}
                                contentEntitiesById={
                                    resultEntities.contentEntitiesById
                                }
                                referencesByContentEntityId={
                                    resultEntities.referencesByContentEntityId
                                }
                                resultCardContext={resultCardContext}
                                collapsedTextLines={6}
                                hideMetadataFooter={false}
                            />
                        ))}
                        {visibleClippingEntities.length === 0 ? (
                            <Empty>
                                <EmptyHeader>
                                    <EmptyDescription>
                                        No clippings match this search.
                                    </EmptyDescription>
                                </EmptyHeader>
                            </Empty>
                        ) : null}
                    </div>
                </div>
            </Card>
        </div>
    )
}
