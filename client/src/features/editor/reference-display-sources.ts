import type { Unsubscribe } from '@app/common/features/core/events/event-emitter'
import { extractMemexReferenceIdsFromJSONContent } from '@app/common/features/annotations/util/reference-content-ids'
import type { ExtUIContextType } from '@/ui-scripts/types'

type ContentEntities = ExtUIContextType['globalState']['contentEntities']

function readPluginSources(globalLogic: ExtUIContextType['globalLogic']) {
    const { settings, tags, views } = globalLogic.plugins
    return {
        highlightColors: settings.state.settings?.highlightColors,
        tagEntities: tags.state.tagEntities,
        views: views.state?.views,
    }
}

function hasReferencedEntityChanged(params: {
    content: unknown
    previous: ContentEntities
    next: ContentEntities
}): boolean {
    for (const id of extractMemexReferenceIdsFromJSONContent(params.content)) {
        const previousEntity = params.previous[id]
        const nextEntity = params.next[id]
        if (previousEntity !== nextEntity) return true
        const targetId =
            nextEntity && 'target_id' in nextEntity
                ? nextEntity.target_id
                : undefined
        if (
            typeof targetId === 'string' &&
            params.previous[targetId] !== params.next[targetId]
        ) {
            return true
        }
    }
    return false
}

/**
 * Reference pills show tag names, view titles, highlight colors and cached
 * entities (see `buildReferenceRuntime`). Calls `onChange` after the current
 * task when one of them changes, so a read-only editor can rebuild its runtime
 * content. Cache changes count only for read-only editors and only for the
 * entities their content references.
 */
export function watchReferenceDisplaySources(params: {
    globalLogic: ExtUIContextType['globalLogic']
    getContent: () => unknown
    isReadOnly: () => boolean
    onChange: () => void
}): Unsubscribe {
    const { globalLogic } = params
    let pluginSources = readPluginSources(globalLogic)
    let contentEntities = globalLogic.state.contentEntities
    let isQueued = false
    let isStopped = false
    const queueChange = () => {
        if (isQueued) return
        isQueued = true
        // Tiptap calls flushSync while it builds node views, which cannot run
        // inside a React commit, so run after the current task.
        queueMicrotask(() => {
            isQueued = false
            if (!isStopped) params.onChange()
        })
    }
    const handlePluginChange = () => {
        const next = readPluginSources(globalLogic)
        if (
            next.highlightColors === pluginSources.highlightColors &&
            next.tagEntities === pluginSources.tagEntities &&
            next.views === pluginSources.views
        ) {
            return
        }
        pluginSources = next
        queueChange()
    }
    const handleGlobalChange = () => {
        const next = globalLogic.state.contentEntities
        if (next === contentEntities) return
        const previous = contentEntities
        contentEntities = next
        if (
            params.isReadOnly() &&
            hasReferencedEntityChanged({
                content: params.getContent(),
                previous,
                next,
            })
        ) {
            queueChange()
        }
    }
    const unsubscribes = [
        globalLogic.plugins.settings.subscribe(handlePluginChange),
        globalLogic.plugins.tags.subscribe(handlePluginChange),
        globalLogic.plugins.views.subscribe(handlePluginChange),
        globalLogic.subscribe(handleGlobalChange),
    ]
    return () => {
        isStopped = true
        for (const unsubscribe of unsubscribes) unsubscribe()
    }
}
