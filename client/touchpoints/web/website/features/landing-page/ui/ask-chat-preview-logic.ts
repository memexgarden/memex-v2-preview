import { Logic } from '@app/common/features/core/logic/logic'
import { createReader } from '@/features/core/logic/global-reader'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { MemexEditorRef } from '@/features/editor/types'
import type { ExtUIContextType, ExtUIEvent } from '@/ui-scripts/types'
import type { SettingsGlobalLogicPluginState } from '@/features/settings/types'
import type { TagsGlobalLogicPluginState } from '@/features/tag-picker/types'
import type { ViewsGlobalLogicPluginState } from '@/features/views/types'
import { LandingAskChatSnapshotPlugin } from './landing-ask-chat-snapshot-plugin'

type LandingAskChatPreviewProps = Pick<
    ExtUIContextType['globalState'],
    'contentEntities' | 'referencesByContentEntityId'
>

type LandingAskChatPreviewPlugins = {
    settings: LandingAskChatSnapshotPlugin<{
        settings: Partial<
            NonNullable<SettingsGlobalLogicPluginState['settings']>
        >
    }>
    tags: LandingAskChatSnapshotPlugin<
        Pick<TagsGlobalLogicPluginState, 'tagEntities'>
    >
    views: LandingAskChatSnapshotPlugin<
        Pick<ViewsGlobalLogicPluginState, 'views'>
    >
}

export interface LandingAskChatPreviewLogicState extends LandingAskChatPreviewProps {
    miniPlayerState: { youtubeId: string; startTime?: number } | null
    activeEditorId: string | null
    user: null
    isMobile: false
}

export class LandingAskChatPreviewLogic extends Logic<
    { initialInputs: LandingAskChatPreviewProps },
    LandingAskChatPreviewLogicState,
    ExtUIEvent,
    LandingAskChatPreviewPlugins
> {
    private readonly editors = new Map<string, MemexEditorRef>()
    readonly reader = createReader(this, {
        hideFullScreenOverlay: () => this.hideFullScreenOverlay(),
        getDefaultHighlightColor: () => undefined,
        addContentEntitiesToCache: (entities: ContentEntity[]) =>
            this.addContentEntitiesToCache(entities),
    })

    constructor(deps: { initialInputs: LandingAskChatPreviewProps }) {
        const props = deps.initialInputs
        super({
            deps,

            initialState: {
                ...props,
                miniPlayerState: null,
                activeEditorId: null,
                user: null,
                isMobile: false,
            },
            plugins: {
                settings: () =>
                    new LandingAskChatSnapshotPlugin({ settings: {} }),
                tags: () =>
                    new LandingAskChatSnapshotPlugin({ tagEntities: {} }),
                views: () =>
                    new LandingAskChatSnapshotPlugin<
                        Pick<ViewsGlobalLogicPluginState, 'views'>
                    >({ views: [] }),
            },
        })
    }

    registerOverlay = (): void => undefined

    unregisterOverlay = (): void => undefined

    registerEditor = (editorId: string, ref: MemexEditorRef | null): void => {
        if (ref == null) {
            this.unregisterEditor(editorId)
            return
        }
        this.editors.set(editorId, ref)
    }

    unregisterEditor = (editorId: string): void => {
        this.editors.delete(editorId)
        if (this.state.activeEditorId === editorId) {
            this.setActiveEditorId(null)
        }
    }

    getEditor = (editorId: string): MemexEditorRef | null =>
        this.editors.get(editorId) ?? null

    getActiveEditor = (): MemexEditorRef | null =>
        this.state.activeEditorId == null
            ? null
            : this.getEditor(this.state.activeEditorId)

    setActiveEditorId = (activeEditorId: string | null): void => {
        if (this.state.activeEditorId === activeEditorId) {
            return
        }
        this.setState({ activeEditorId })
    }

    setComposerEditor = (ref: MemexEditorRef | null): void => {
        const editorId = 'landing-page-ask-composer'
        this.registerEditor(editorId, ref)
        if (ref != null) {
            this.setActiveEditorId(editorId)
        }
    }

    addContentEntitiesToCache = (entities: ContentEntity[]): void => {
        const contentEntities = { ...this.state.contentEntities }
        for (const entity of entities) {
            contentEntities[entity.id] = entity
        }
        this.setState({ contentEntities })
    }

    isActionAllowed = async (): Promise<boolean> => true

    requestUpgradeFlow = (): void => undefined

    openVideoMiniPlayer = async (
        youtubeId: string,
        startTime?: number,
    ): Promise<void> => {
        this.setState({ miniPlayerState: { youtubeId, startTime } })
    }

    hideFullScreenOverlay = (): void => {
        this.setState({ miniPlayerState: null })
    }
}
