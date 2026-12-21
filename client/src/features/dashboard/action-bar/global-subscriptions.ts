import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    resolveContentEntityByAnyId,
    resolveCurrentContentEntity,
    resolveUserLibraryIdByAnyId,
} from '@/features/global-ui-state/ui/base-logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { DashboardActionBarProps } from './logic'
import {
    buildDashboardImportProgress,
    type DashboardImportProgressModel,
} from '../import-progress-model'

type GlobalState = ExtUIContextType['globalState']

export function useDashboardActionBarLogicInputs(
    context: Pick<
        ExtUIContextType,
        'globalLogic' | 'events' | 'uiCapabilities'
    >,
): DashboardActionBarProps {
    const globalState = useLogicState(context.globalLogic)
    const userKindleImportConfig =
        globalState.user?.settings?.kindleImport?.config
    const userId = globalState.user?.id
    return {
        events: context.events,
        uiCapabilities: context.uiCapabilities,
        userKindleImportConfig,
        userId,
    }
}

export function useDashboardImportProgress(
    globalLogic: ExtUIContextType['globalLogic'],
): DashboardImportProgressModel | null {
    const bulkProgress = useLogicState(globalLogic.bulkImportProgress)
    return buildDashboardImportProgress({ bulkProgress })
}

const getCurrentPageContentEntityId = (state: GlobalState) => {
    const currentContentEntity = resolveCurrentContentEntity(state)
    return (
        resolveUserLibraryIdByAnyId(state, currentContentEntity?.id) ??
        currentContentEntity?.id
    )
}

const getReferenceCacheKeysForContentEntity = (
    state: GlobalState,
    currentContentEntityId?: string,
) => {
    const keys = new Set<string>()
    const addKey = (value: unknown) => {
        if (typeof value === 'string' && value.trim().length > 0) {
            keys.add(value)
        }
    }
    addKey(state.currentContentEntity)
    addKey(currentContentEntityId)
    const entity = resolveContentEntityByAnyId(
        state,
        currentContentEntityId ?? state.currentContentEntity,
    )
    addKey(entity?.id)
    return [...keys]
}

export const selectCurrentPageHasNotes = (state: GlobalState): boolean =>
    getReferenceCacheKeysForContentEntity(
        state,
        getCurrentPageContentEntityId(state),
    ).some((key) =>
        getContentEntityReferenceIds(
            state.referencesByContentEntityId?.[key]?.contentEntityIds,
        ).some(
            (id) =>
                resolveContentEntityByAnyId(state, id)?.type === 'annotation',
        ),
    )

export const selectIsCurrentPageSaved = (state: GlobalState): boolean => {
    const currentContentEntity = resolveCurrentContentEntity(state)
    if (currentContentEntity == null) {
        return false
    }
    return (
        currentContentEntity.unsaved !== true ||
        state.optimisticSavedContentEntityIds.has(currentContentEntity.id) ||
        (currentContentEntity.tag_ids?.length ?? 0) > 0 ||
        selectCurrentPageHasNotes(state)
    )
}
