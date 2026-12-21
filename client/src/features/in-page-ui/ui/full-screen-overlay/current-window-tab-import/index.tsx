import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { ResolvedImageProps } from '@/features/image-support/types'
import type { ComponentType, FC } from 'react'

import { Alert } from '@/features/core/ui/coss/alert'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { Empty as EmptyState } from '@/features/core/ui/coss/empty'

import {
    ToggleGroup,
    ToggleGroupItem,
} from '@/features/core/ui/coss/toggle-group'
import { TagPickerPillList } from '@/features/core/ui/components/tag-picker-pill-list'
import type {
    SupportedCurrentWindowTabImportPreview,
    UnsupportedCurrentWindowTabImportPreview,
} from '@/features/page-interactions/services/types'
import type { TagPickerProps } from '@/features/tag-picker/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import { CurrentWindowTabImportOverlayLogic } from './current-window-tab-import-overlay-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { PlusIcon, XIcon } from '@/features/icons'

export interface CurrentWindowTabImportComponents {
    ResolvedImage: ComponentType<ResolvedImageProps>
    TagPicker: ComponentType<TagPickerProps>
}

export const CurrentWindowTabImportOverlay: FC<
    CurrentWindowTabImportComponents
> = ({ ResolvedImage, TagPicker }) => {
    const context = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: CurrentWindowTabImportOverlayLogic,
        deps: {
            bgModules: context.bgModules,
            tags: context.globalLogic.plugins.tags.reader,
        },
        inputs: { onCloseOverlay: context.globalLogic.hideFullScreenOverlay },
    })

    const removedTabIds = new Set(state.removedSupportedTabIds)
    const supportedTabs = (state.preview?.supportedTabs ?? []).filter(
        (tab) => !removedTabIds.has(tab.tabId),
    )

    const unsupportedTabs = state.preview?.unsupportedTabs ?? []
    const supportedCount = supportedTabs.length
    const visibleTabs =
        state.activeList === 'supported' ? supportedTabs : unsupportedTabs
    const isLoading = state.loadState === 'running'
    const isImporting = state.saveState === 'running'
    const tagsState = useLogicState(context.globalLogic.plugins.tags)
    const tagsById = tagsState.tagEntities
    const selectedTags = state.selectedTagIds
        .map((tagId) => tagsById[tagId])
        .filter((tag): tag is TagEntity => tag != null)

    return (
        <div
            data-current-window-tab-import
            className={
                'w-190 max-w-full h-170 max-h-full p-6 flex flex-col gap-4 text-foreground'
            }
        >
            <div
                className={
                    'flex items-center justify-between gap-4 max-sm:flex-col max-sm:items-stretch'
                }
            >
                <h2>Import {supportedCount} tabs of current window?</h2>
                <ToggleGroup
                    aria-label="Tab import list"
                    size="sm"
                    variant="outline"
                    value={[state.activeList]}
                    onValueChange={(values) =>
                        logic.activateList(
                            values[0] === 'supported' ||
                                values[0] === 'unsupported'
                                ? values[0]
                                : state.activeList,
                        )
                    }
                >
                    <ToggleGroupItem
                        value="supported"
                        aria-label={`Supported tabs (${supportedCount})`}
                    >
                        Supported ({supportedCount})
                    </ToggleGroupItem>
                    <ToggleGroupItem
                        value="unsupported"
                        aria-label={`Unsupported tabs (${unsupportedTabs.length})`}
                    >
                        Unsupported ({unsupportedTabs.length})
                    </ToggleGroupItem>
                </ToggleGroup>
            </div>

            <ScrollArea className={'flex flex-col flex-1'}>
                <div className={'flex flex-col gap-2'}>
                    {isLoading ? (
                        <EmptyState>Loading tabs...</EmptyState>
                    ) : visibleTabs.length === 0 ? (
                        <EmptyState>
                            {state.activeList === 'supported'
                                ? 'No supported tabs found.'
                                : 'No unsupported tabs found.'}
                        </EmptyState>
                    ) : (
                        visibleTabs.map((tab) =>
                            state.activeList === 'supported' ? (
                                <SupportedTabRow
                                    ResolvedImage={ResolvedImage}
                                    key={
                                        (
                                            tab as SupportedCurrentWindowTabImportPreview
                                        ).tabId
                                    }
                                    tab={
                                        tab as SupportedCurrentWindowTabImportPreview
                                    }
                                    onRemove={logic.removeSupportedTab}
                                />
                            ) : (
                                <UnsupportedTabRow
                                    key={`${(tab as UnsupportedCurrentWindowTabImportPreview).tabId ?? 'missing'}-${tab.url ?? tab.title}`}
                                    tab={
                                        tab as UnsupportedCurrentWindowTabImportPreview
                                    }
                                />
                            ),
                        )
                    )}
                </div>
            </ScrollArea>

            <section
                className={'flex-none min-h-0 flex flex-col gap-2'}
                data-current-window-tab-import-tag-picker
            >
                <h3>Assign Tags</h3>
                <TagPickerPillList
                    tags={selectedTags}
                    triggerLabel="Add tag"
                    triggerIcon={PlusIcon}
                    showTrigger
                    triggerPosition="start"
                    hoveringTagId={state.hoveringTagId}
                    onTagMouseEnter={logic.setHoveringTagId}
                    onTagMouseLeave={() => logic.setHoveringTagId(null)}
                    onTagClick={(_tagId, event) => {
                        logic.openTagPicker(event.currentTarget as HTMLElement)
                    }}
                    onTagRemoveClick={(tagId, event) => {
                        event.stopPropagation()
                        logic.removeSelectedTag(tagId)
                    }}
                    onTriggerClick={(event) => {
                        logic.openTagPicker(event.currentTarget)
                    }}
                />
                {state.tagPickerTarget ? (
                    <TagPicker
                        targetRef={state.tagPickerTarget}
                        placement="top-start"
                        displayContext="searchFilters"
                        autoFocusSearch
                        allowAutoTagRuleActions={false}
                        surfacePadding="8px"
                        selectedTagIds={state.selectedTagIds}
                        showListModeToggle
                        onSelect={logic.toggleSelectedTag}
                        onEscape={logic.closeTagPicker}
                    />
                ) : null}
            </section>

            {state.loadError || state.saveError ? (
                <Alert variant={'error'}>
                    {state.loadError ?? state.saveError}
                </Alert>
            ) : null}

            <div
                className={
                    'flex-none flex justify-end gap-2 max-sm:flex-col-reverse'
                }
            >
                <ButtonComponent onClick={logic.cancel} disabled={isImporting}>
                    {'Cancel'}
                </ButtonComponent>
                <ButtonComponent
                    variant="default"
                    onClick={() => void logic.confirmImport(supportedTabs)}
                    disabled={supportedCount === 0 || isImporting || isLoading}
                    loading={isImporting}
                >{`Import ${supportedCount} tabs`}</ButtonComponent>
            </div>
        </div>
    )
}

function SupportedTabRow({
    ResolvedImage,
    tab,
    onRemove,
}: {
    ResolvedImage: CurrentWindowTabImportComponents['ResolvedImage']
    tab: SupportedCurrentWindowTabImportPreview
    onRemove: (tabId: number) => void
}) {
    return (
        <div className={cn('group relative flex items-start pr-8')}>
            <span className={cn('relative size-8 shrink-0')}>
                {tab.faviconUrl ? (
                    <ResolvedImage
                        src={tab.faviconUrl}
                        alt=""
                        className={cn('size-4.5 object-contain')}
                    />
                ) : null}
            </span>
            <div className={'min-w-0 flex-1 flex flex-col gap-0.5'}>
                <span>{tab.title}</span>
                <span>{tab.url}</span>
            </div>
            <div className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                <LazyTooltip
                    render={
                        <ButtonComponent
                            variant="outline"
                            size={'sm'}
                            aria-label={`Remove ${tab.title}`}
                            onClick={(event) => {
                                event.stopPropagation()
                                onRemove(tab.tabId)
                            }}
                        >
                            {<XIcon size="16px" className="shrink-0" />}
                        </ButtonComponent>
                    }
                    side="top"
                    align="center"
                    sideOffset={4}
                    content={'Remove from import'}
                />
            </div>
        </div>
    )
}

function UnsupportedTabRow({
    tab,
}: {
    tab: UnsupportedCurrentWindowTabImportPreview
}) {
    return (
        <div className={cn('group relative flex items-start pr-8')}>
            <span className={cn('relative size-8 shrink-0')}>
                <XIcon className="shrink-0" />
            </span>
            <div className={'min-w-0 flex-1 flex flex-col gap-0.5'}>
                <span>{tab.title}</span>
                <span>{tab.url ?? tab.reason}</span>
                {tab.url ? <span>{tab.reason}</span> : null}
            </div>
        </div>
    )
}
