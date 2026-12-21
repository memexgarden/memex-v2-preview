import { Logic } from '@app/common/features/core/logic/logic'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { MemexContentEntityResolver } from '../content-entity-resolver'
import type { MemexEditorContextValue } from './contexts'
import {
    ReferencePopoutPlugin,
    type ReferenceMouseEvent,
    type ReferencePopoutDeps,
} from './nodes-logic'
import {
    closeMobileSidebarBeforeReferenceNavigation,
    type ReferenceMediaNavigation,
    emitScrollToReference,
    seekTranscriptReferenceOnCurrentPage,
} from './reference-navigation'
import type { MemexReferenceChipKind } from './reference-chip-view'

export interface ReferenceChipActivation {
    kind: MemexReferenceChipKind
    contentId: string
    selectorId: string | null
    targetContentId: string | null
    referenceType: string | null
    chatMessageId: string | null
    youtubeId: string | null
    startTime: number | null
    endTime: number | null
    annotationContent: unknown
    attrs: Record<string, unknown>
    currentContentId: string | null
    editorContext: MemexEditorContextValue['editorContext']
    onReferenceActivate: MemexEditorContextValue['onReferenceActivate']
    contentEntityResolver: MemexContentEntityResolver
    navigation: ReferenceMediaNavigation
    services: ExtUIContextType['services']
    bgModules: ExtUIContextType['bgModules']
    events: ExtUIContextType['events']
    runtimeConfig: ImageUrlRuntimeConfig
}

/**
 * Navigation for one reference chip. Reuses the reference navigation of the
 * editor pills: host activation first, then chat routing, transcript seeking,
 * highlight scrolling, or the content preview popout.
 */
export class ReferenceChipLogic extends Logic<
    ReferencePopoutDeps,
    object,
    never,
    { popout: ReferencePopoutPlugin }
> {
    constructor(deps: ReferencePopoutDeps) {
        super({
            deps,
            initialState: {},
            plugins: { popout: (deps) => new ReferencePopoutPlugin(deps) },
        })
    }

    activate = (
        event: ReferenceMouseEvent,
        params: ReferenceChipActivation,
    ): void => {
        event.stopPropagation()
        const handledByHost = params.onReferenceActivate?.({
            event,
            contentId: params.selectorId ?? params.contentId,
            targetContentId: params.targetContentId,
            referenceType: params.referenceType,
            ...(params.startTime != null
                ? { startTime: params.startTime }
                : {}),
            ...(params.endTime != null ? { endTime: params.endTime } : {}),
            attrs: params.attrs,
        })
        if (handledByHost === true) {
            return
        }
        switch (params.kind) {
            case 'chat-message':
                this.plugins.popout.openChatMessageOrTogglePopout(event, {
                    isChatMessage: true,
                    contentId: params.contentId,
                    chatMessageId: params.chatMessageId,
                    events: params.events,
                })
                return
            case 'youtube-segment':
                if (params.startTime != null) {
                    event.preventDefault()
                    void this.seekTranscript(params, params.startTime)
                    return
                }
                break
            case 'note':
                this.plugins.popout.openAnnotationReference(event, {
                    contentEntityResolver: params.contentEntityResolver,
                    annotationContent: params.annotationContent,
                    selectorId: params.selectorId,
                    contentId: params.contentId,
                    navigation: params.navigation,
                    runtimeConfig: params.runtimeConfig,
                })
                return
            case 'highlight':
                emitScrollToReference({
                    globalLogic: params.navigation,
                    runtimeConfig: params.runtimeConfig,
                    contentId: params.selectorId ?? params.contentId,
                })
                return
            default:
                break
        }
        if (this.plugins.popout.state.showPopout) {
            this.plugins.popout.closePopout()
        } else {
            this.plugins.popout.openPopout()
        }
    }

    private seekTranscript = async (
        params: ReferenceChipActivation,
        startTime: number,
    ): Promise<void> => {
        try {
            closeMobileSidebarBeforeReferenceNavigation(params.navigation)
            await seekTranscriptReferenceOnCurrentPage({
                startTime,
                ...(params.youtubeId != null
                    ? { youtubeId: params.youtubeId }
                    : {}),
                shouldForceMiniPlayer:
                    params.editorContext === 'agent-chat' &&
                    window.location.pathname.startsWith('/dashboard'),
                currentContentId: params.currentContentId,
                targetContentId: params.targetContentId,
                globalLogic: params.navigation,
                services: params.services,
            })
        } catch (error) {
            params.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'reference-chip-seek-transcript',
                    errorClass: 'red',
                },
            })
            params.navigation.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'Could not open this video segment.',
            })
        }
    }
}
