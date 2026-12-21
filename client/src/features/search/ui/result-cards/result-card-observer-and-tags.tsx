import type { TaskState } from '@app/common/features/core/logic/logic'
import {
    getSpecialTagTypeFromTag,
    SPECIAL_TAG_TYPE_TO_NAME,
} from '@app/common/features/page-interactions/constants'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import { useLayoutEffect, type ReactNode } from 'react'
import {
    useLogicState,
    type LogicStateStore,
} from '@/features/core/logic/use-logic-state'
import { TagPickerPillList } from '@/features/core/ui/components/tag-picker-pill-list'
import { Skeleton } from '@/features/core/ui/coss/skeleton'
import { HashIcon } from '@/features/icons'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { ResultCardActions } from './logic-state'
import type { ResultCardHeightChangeHandler } from './index'
import type { ResultCardShellLogic } from './result-card-shell-logic'
import { useSearchResultDetails } from './search-result-details'
import { SPECIAL_TAG_TYPE_TO_ICON } from './utils/top-level-helpers'

type ResultCardGlobalState = ExtUIContextType['globalState']
type ResultCardSettings = NonNullable<
    ExtUIContextType['globalLogic']['plugins']['settings']['state']['settings']
>

export const emptyResultTagStore: LogicStateStore<{
    loadState: TaskState
    tagEntities: Record<string, TagEntity>
}> = {
    state: { loadState: 'success', tagEntities: {} },
    subscribe: () => () => {},
}

export function ResultCardTagPills({
    tagStore,
    passedTagEntitiesById,
    resultTagIds,
    isBrowseResult,
    isGrid,
    contentId,
    effectiveDisableActions,
    logic,
    resultActions,
    hoveringTagId,
    heightMeasurementKey,
    onResultCardHeightMayChange,
    widthMeasurementKey,
}: {
    tagStore: typeof emptyResultTagStore
    passedTagEntitiesById?: Record<string, TagEntity>
    resultTagIds: string[]
    isBrowseResult: boolean
    isGrid: boolean
    contentId: string
    effectiveDisableActions?: boolean
    logic: ResultCardShellLogic
    resultActions?: ResultCardActions
    hoveringTagId?: string | null
    heightMeasurementKey?: string
    onResultCardHeightMayChange?: ResultCardHeightChangeHandler
    widthMeasurementKey?: number
}) {
    const { contentId: detailContentId, state: details } =
        useSearchResultDetails()
    const tagsState = useLogicState(
        passedTagEntitiesById == null ? tagStore : emptyResultTagStore,
    )
    const resultTags: TagEntity[] = []
    const hasPendingBrowseTags =
        isBrowseResult &&
        detailContentId != null &&
        details.browsePendingTagNamesByContentEntityId[detailContentId] === true
    const isLoadingTags =
        !isBrowseResult &&
        (tagsState.loadState === 'pristine' ||
            tagsState.loadState === 'running')
    let pendingTagCount = 0
    if (hasPendingBrowseTags) {
        pendingTagCount = resultTagIds.length
    } else {
        for (const tagId of resultTagIds) {
            const tag = (passedTagEntitiesById ?? tagsState.tagEntities)[tagId]
            if (tag) {
                resultTags.push(tag)
            } else if (isLoadingTags) {
                pendingTagCount += 1
            }
        }
    }
    const tagLayoutKey = resultTags
        .filter((tag) => !tag.hidden)
        .map((tag) => [tag.id, tag.name])
        .join('\0')
    // Effect: updates the tag picker anchor and the virtual card height after the tag row changes.
    useLayoutEffect(() => {
        return logic.syncTagRowLayout({
            heightMeasurementKey,
            pendingTagCount,
            isBrowseResult,
            isGrid,
            onResultCardHeightMayChange,
        })
    }, [
        logic,
        heightMeasurementKey,
        onResultCardHeightMayChange,
        isBrowseResult,
        isGrid,
        pendingTagCount,
        // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the tag row and card width change the height
        tagLayoutKey,
        widthMeasurementKey,
    ])
    const hasTags = resultTags.length > 0
    return hasTags || pendingTagCount > 0 ? (
        <>
            {hasTags ? (
                <TagPickerPillList
                    inline
                    tags={resultTags}
                    showTrigger={false}
                    isDisabled={effectiveDisableActions}
                    hoveringTagId={hoveringTagId}
                    firstTagRef={(element) =>
                        logic.setFirstTagPillElement(element)
                    }
                    onTagMouseEnter={(tagId) =>
                        logic.handleTagMouseEnter(
                            tagId,
                            effectiveDisableActions,
                        )
                    }
                    onTagMouseLeave={() => logic.handleTagMouseLeave()}
                    onTagClick={(tagId, event) =>
                        logic.handleTagFilterClick(tagId, event, {
                            disableActions: effectiveDisableActions,
                            onAddTagFilterAndOpenSidebar:
                                resultActions?.addTagFilterAndOpenSidebar,
                        })
                    }
                    onTagRemoveClick={(tagId, event) =>
                        logic.handleTagRemoveClick(tagId, event, {
                            contentId,
                            disableActions: effectiveDisableActions,
                            onRemoveTag: resultActions?.removeTag,
                        })
                    }
                    getTagIcon={(tag) => {
                        const specialTagType = getSpecialTagTypeFromTag(tag)
                        return specialTagType != null
                            ? SPECIAL_TAG_TYPE_TO_ICON[specialTagType]
                            : HashIcon
                    }}
                    getTagLabel={(tag) => {
                        const specialTagType = getSpecialTagTypeFromTag(tag)
                        return specialTagType != null
                            ? SPECIAL_TAG_TYPE_TO_NAME[specialTagType]
                            : tag.name
                    }}
                />
            ) : null}
            {pendingTagCount > 0 && (
                <span className="flex min-w-0 max-w-full gap-1 overflow-hidden">
                    {Array.from({ length: pendingTagCount }, (_, index) => (
                        <Skeleton
                            key={index}
                            aria-hidden="true"
                            className="h-6 w-16 min-w-0"
                        />
                    ))}
                </span>
            )}
        </>
    ) : null
}

export type ResultCardObservedState = {
    searchResultDateFormat?: NonNullable<
        ResultCardSettings['searchResultDateFormat']
    >['config']
    resultTemplates?: NonNullable<
        ResultCardSettings['resultTemplates']
    >['config']['templates']
    shortcutActions?: NonNullable<ResultCardSettings['shortcuts']>['actions']
    autoTaggingRulesById?: ExtUIContextType['globalLogic']['plugins']['autoTagging']['state']['rulesById']
    currentContentEntity?: ResultCardGlobalState['currentContentEntity']
    contentEntities?: ResultCardGlobalState['contentEntities']
    referencesByContentEntityId?: ResultCardGlobalState['referencesByContentEntityId']
    currentUserId?: string
    deviceInfo?: ResultCardGlobalState['deviceInfo']
    contentProcessingByEntityId?: ResultCardGlobalState['contentProcessingByEntityId']
    usersById?: Record<string, unknown>
    isSavingEntity?: boolean
}

export type ResultCardObservedGlobalFields = {
    contentEntities?: boolean
    referencesByContentEntityId?: boolean
    currentUserId?: boolean
    deviceInfo?: boolean
    contentProcessingByEntityId?: boolean
    usersById?: boolean
}

export type ResultCardObserverProps = {
    globalLogic: ExtUIContextType['globalLogic']
    entityId?: string
    observe: ResultCardObservedGlobalFields
    children: (state: ResultCardObservedState) => ReactNode
}

export const ResultCardObserver = ({
    globalLogic,
    entityId,
    observe,
    children,
}: ResultCardObserverProps) => {
    const observeContentEntities = observe.contentEntities === true
    const observeReferences = observe.referencesByContentEntityId === true
    const observeCurrentUserId = observe.currentUserId === true
    const observeDeviceInfo = observe.deviceInfo === true
    const observeContentProcessing =
        observe.contentProcessingByEntityId === true
    const observeUsersById = observe.usersById === true
    const settingsState = useLogicState(globalLogic.plugins.settings)
    const autoTaggingState = useLogicState(globalLogic.plugins.autoTagging)
    const globalState = useLogicState(globalLogic)
    const searchResultDateFormat =
        settingsState.settings?.searchResultDateFormat?.config
    const resultTemplates =
        settingsState.settings?.resultTemplates?.config.templates
    const shortcutActions = settingsState.settings?.shortcuts?.actions
    const autoTaggingRulesById = autoTaggingState.rulesById
    const currentContentEntity = globalState.currentContentEntity
    const contentEntities = observeContentEntities
        ? globalState.contentEntities
        : undefined
    const referencesByContentEntityId = observeReferences
        ? globalState.referencesByContentEntityId
        : undefined
    const currentUserId = observeCurrentUserId
        ? globalState.user?.id
        : undefined
    const deviceInfo = observeDeviceInfo ? globalState.deviceInfo : undefined
    const hasActiveLibraryAutoTaggingRules = Object.values(
        autoTaggingRulesById ?? {},
    ).some((rule) => rule.enabled)
    const contentProcessingByEntityId =
        observeContentProcessing && hasActiveLibraryAutoTaggingRules
            ? globalState.contentProcessingByEntityId
            : undefined
    const usersById = observeUsersById
        ? (globalState as { usersById?: Record<string, unknown> }).usersById
        : undefined
    const isSavingEntity =
        entityId != null &&
        globalState.savingContentEntityIds[entityId] === true
    return children({
        searchResultDateFormat,
        resultTemplates,
        shortcutActions,
        autoTaggingRulesById,
        currentContentEntity,
        contentEntities,
        referencesByContentEntityId,
        currentUserId,
        deviceInfo,
        contentProcessingByEntityId,
        usersById,
        isSavingEntity,
    })
}
